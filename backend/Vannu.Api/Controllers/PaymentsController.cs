using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Dtos;
using Vannu.Api.Models;
using Vannu.Api.Services;

namespace Vannu.Api.Controllers;

[ApiController]
[Route("api/payments")]
[Authorize]
[EnableRateLimiting("payments")]
public class PaymentsController : ControllerBase
{
    private enum PaymentApplyOutcome { Applied, AlreadyPaid, Conflict, AmountMismatch }

    private sealed record CapturedApplyResult(
        PaymentApplyOutcome Outcome,
        string OrderRef,
        string OrderStatus,
        string PaymentStatus);

    private sealed record OrderGatewayInfo(
        int Id,
        string Ref,
        decimal Total,
        string OrderStatus,
        string PaymentStatus,
        string? ProviderPaymentId);

    private readonly AppDbContext _db;
    private readonly RazorpayService _razorpay;
    private readonly OrderLifecycleService _lifecycle;
    private readonly OrderEmailService _orderEmail;
    private readonly ILogger<PaymentsController> _log;

    public PaymentsController(
        AppDbContext db,
        RazorpayService razorpay,
        OrderLifecycleService lifecycle,
        OrderEmailService orderEmail,
        ILogger<PaymentsController> log)
    {
        _db = db;
        _razorpay = razorpay;
        _lifecycle = lifecycle;
        _orderEmail = orderEmail;
        _log = log;
    }

    /// <summary>
    /// Verifies the checkout.js callback signature, then asks Razorpay for the
    /// authoritative payment record before marking the order paid. The browser
    /// callback alone is never trusted.
    /// </summary>
    [HttpPost("razorpay/verify")]
    public async Task<IActionResult> VerifyRazorpay(PaymentVerifyRequest req)
    {
        if (!_razorpay.IsConfigured)
            return StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { message = "Online payments aren't available right now. Please try again later." });

        if (string.IsNullOrWhiteSpace(req.OrderRef) ||
            string.IsNullOrWhiteSpace(req.RazorpayOrderId) ||
            string.IsNullOrWhiteSpace(req.RazorpayPaymentId) ||
            string.IsNullOrWhiteSpace(req.RazorpaySignature))
            return BadRequest(new { message = "Incomplete payment verification request." });

        if (!_razorpay.VerifyCheckoutSignature(req.RazorpayOrderId, req.RazorpayPaymentId, req.RazorpaySignature))
            return BadRequest(new { message = "Payment signature verification failed." });

        if (!int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var uid))
            return Unauthorized();

        // Pre-flight reads are untracked; every state change reloads under locks.
        var info = await _db.Orders.AsNoTracking()
            .Where(o => o.Ref == req.OrderRef && o.UserId == uid)
            .Select(o => new
            {
                o.Id,
                o.Ref,
                o.Total,
                o.Status,
                ProviderOrderId = o.Payment != null ? o.Payment.ProviderOrderId : null,
                PaymentStatus = o.Payment != null ? o.Payment.Status : null,
                ProviderPaymentId = o.Payment != null ? o.Payment.ProviderPaymentId : null
            })
            .SingleOrDefaultAsync();

        if (info?.ProviderOrderId is null)
            return NotFound(new { message = "Order or payment not found." });
        if (info.ProviderOrderId != req.RazorpayOrderId)
            return BadRequest(new { message = "Payment does not belong to this order." });

        // Idempotent replay: the same successful callback may arrive more than once.
        // ApplyCapturedAsync re-checks terminal states under the order lock and will
        // never reopen a paid/refunded payment.
        if (info.PaymentStatus is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
        {
            if (string.Equals(info.ProviderPaymentId, req.RazorpayPaymentId, StringComparison.Ordinal))
            {
                var replay = await ApplyCapturedAsync(
                    info.Id, req.RazorpayPaymentId, 0, "INR", null, "checkout replay");
                return replay.Outcome == PaymentApplyOutcome.AlreadyPaid
                    ? Ok(ToVerifyResponse(replay))
                    : Conflict(new { message = "This order was already paid by a different transaction." });
            }

            return Conflict(new { message = "This order was already paid by a different transaction." });
        }

        var payment = await _razorpay.FetchPaymentAsync(req.RazorpayPaymentId);
        if (payment is null)
            return StatusCode(StatusCodes.Status502BadGateway,
                new { message = "Couldn't confirm the payment with Razorpay. Please retry in a moment." });

        if (payment.Id != req.RazorpayPaymentId || payment.OrderId != req.RazorpayOrderId)
        {
            _log.LogWarning(
                "Payment lookup mismatch for {OrderRef}: expected order {ExpectedOrder} / payment {ExpectedPayment}, got {ActualOrder} / {ActualPayment}.",
                info.Ref, req.RazorpayOrderId, req.RazorpayPaymentId, payment.OrderId, payment.Id);
            return BadRequest(new { message = "Payment details don't match this order." });
        }

        if (payment.Status == "failed")
        {
            await MarkFailedAsync(info.Id, payment.Id);
            return BadRequest(new { message = payment.ErrorDescription ?? "The payment failed at Razorpay." });
        }

        // An expired/cancelled order must not be captured now. Auto-captured
        // payments still flow through below so the customer is refunded; an
        // uncaptured authorization is simply left to lapse at Razorpay.
        if (info.Status == "Cancelled" && !payment.Captured && payment.Status != "captured")
        {
            _log.LogWarning(
                "Checkout verification for cancelled/expired order {OrderRef} with uncaptured payment {PaymentId}; not capturing.",
                info.Ref, payment.Id);
            return Conflict(new
            {
                message = "This order was cancelled because payment wasn't completed in time. If money was debited, it will be refunded automatically."
            });
        }

        // Manual-capture Razorpay accounts authorize first; capture before marking paid.
        if (!payment.Captured && payment.Status == "authorized")
        {
            var expectedPaise = RazorpayService.ToPaise(info.Total);
            var captured = await _razorpay.CapturePaymentAsync(payment.Id, expectedPaise, "INR");
            if (captured is null)
            {
                _log.LogError("Razorpay capture failed for order {OrderRef} / payment {PaymentId}.",
                    info.Ref, payment.Id);
                return StatusCode(StatusCodes.Status502BadGateway,
                    new { message = "Payment was authorized but could not be captured. Please contact support." });
            }
            payment = captured;

            if (payment.OrderId != req.RazorpayOrderId)
            {
                _log.LogError("Razorpay capture returned order {ActualOrder} for {OrderRef}; expected {ExpectedOrder}.",
                    payment.OrderId, info.Ref, req.RazorpayOrderId);
                return StatusCode(StatusCodes.Status502BadGateway,
                    new { message = "Payment capture returned an unexpected order. Please contact support." });
            }
        }

        if (!payment.Captured && payment.Status != "captured")
            return Conflict(new { message = "Payment is not captured yet. Please retry in a moment." });

        var result = await ApplyCapturedAsync(
            info.Id, payment.Id, payment.Amount, payment.Currency, payment.Method, "checkout verify");

        return result.Outcome switch
        {
            PaymentApplyOutcome.Applied or PaymentApplyOutcome.AlreadyPaid => Ok(ToVerifyResponse(result)),
            PaymentApplyOutcome.AmountMismatch =>
                Conflict(new { message = "The paid amount doesn't match this order. Contact support before retrying." }),
            _ => Conflict(new { message = "This order was already paid by a different transaction." })
        };
    }

    /// <summary>
    /// Razorpay webhook endpoint. Anonymous (Razorpay has no JWT) but every request
    /// must carry a valid HMAC-SHA256 signature of the raw body using the webhook
    /// secret. Handles capture/paid/failure/refund events idempotently.
    /// </summary>
    [HttpPost("razorpay/webhook")]
    [AllowAnonymous]
    [RequestSizeLimit(1_048_576)]
    public async Task<IActionResult> RazorpayWebhook()
    {
        if (!_razorpay.IsWebhookConfigured)
        {
            _log.LogWarning("Razorpay webhook received, but Razorpay:WebhookSecret is not configured.");
            return StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { message = "Webhook not configured." });
        }

        Request.EnableBuffering();
        string raw;
        using (var reader = new StreamReader(
            Request.Body, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, leaveOpen: true))
        {
            raw = await reader.ReadToEndAsync();
            Request.Body.Position = 0;
        }

        var signature = Request.Headers["X-Razorpay-Signature"].ToString();
        if (!_razorpay.VerifyWebhookSignature(raw, signature))
        {
            _log.LogWarning("Razorpay webhook rejected — invalid signature from {Ip}.",
                HttpContext.Connection.RemoteIpAddress);
            return BadRequest(new { message = "Invalid webhook signature." });
        }

        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(raw);
        }
        catch (JsonException)
        {
            _log.LogWarning("Razorpay webhook rejected — malformed JSON.");
            return BadRequest(new { message = "Malformed webhook payload." });
        }

        using (doc)
        {
            var root = doc.RootElement;
            var eventName = GetString(root, "event");
            var eventId = Request.Headers["X-Razorpay-Event-Id"].ToString();
            if (string.IsNullOrWhiteSpace(eventId)) eventId = GetString(root, "id");

            _log.LogInformation("Razorpay webhook {Event} ({EventId}) received.", eventName, eventId);

            switch (eventName)
            {
                case "payment.captured":
                case "order.paid":
                {
                    var payment = Entity(root, "payment");
                    if (payment is null)
                    {
                        _log.LogWarning("Razorpay {Event} webhook had no payment entity.", eventName);
                        break;
                    }
                    await HandleCapturedWebhookAsync(payment.Value);
                    break;
                }

                case "payment.authorized":
                {
                    var payment = Entity(root, "payment");
                    if (payment is null)
                    {
                        _log.LogWarning("Razorpay payment.authorized webhook had no payment entity.");
                        break;
                    }
                    return await HandleAuthorizedWebhookAsync(payment.Value);
                }

                case "payment.failed":
                {
                    var payment = Entity(root, "payment");
                    if (payment is null)
                    {
                        _log.LogWarning("Razorpay payment.failed webhook had no payment entity.");
                        break;
                    }
                    await HandleFailedWebhookAsync(payment.Value);
                    break;
                }

                case "refund.processed":
                {
                    var refund = Entity(root, "refund");
                    if (refund is null)
                    {
                        _log.LogWarning("Razorpay refund.processed webhook had no refund entity.");
                        break;
                    }
                    await HandleRefundWebhookAsync(refund.Value);
                    break;
                }

                default:
                    _log.LogInformation("Razorpay webhook {Event} ignored.", eventName);
                    break;
            }
        }

        return Ok(new { received = true });
    }

    private static object ToVerifyResponse(CapturedApplyResult result) => new
    {
        verified = true,
        orderRef = result.OrderRef,
        status = result.OrderStatus,
        paymentStatus = result.PaymentStatus,
        refundPending = result.PaymentStatus == "RefundPending"
    };

    private async Task HandleCapturedWebhookAsync(JsonElement payment)
    {
        var razorpayOrderId = GetString(payment, "order_id");
        var paymentId = GetString(payment, "id");
        var amount = GetLong(payment, "amount") ?? 0;
        var currency = GetString(payment, "currency") ?? "";
        var method = GetString(payment, "method");

        if (string.IsNullOrWhiteSpace(razorpayOrderId) || string.IsNullOrWhiteSpace(paymentId))
        {
            _log.LogWarning("Razorpay captured webhook is missing the order or payment id.");
            return;
        }

        var info = await FindOrderByGatewayOrderAsync(razorpayOrderId);
        if (info is null)
        {
            _log.LogWarning("Razorpay captured webhook for unknown order {RazorpayOrderId} ({PaymentId}) — ignored.",
                razorpayOrderId, paymentId);
            return;
        }

        var result = await ApplyCapturedAsync(
            info.Id, paymentId, amount, currency, method, "payment webhook");
        _log.LogInformation("Razorpay captured webhook {PaymentId} for {OrderRef}: {Outcome}.",
            paymentId, info.Ref, result.Outcome);
    }

    private async Task<IActionResult> HandleAuthorizedWebhookAsync(JsonElement payment)
    {
        var razorpayOrderId = GetString(payment, "order_id");
        var paymentId = GetString(payment, "id");
        var amount = GetLong(payment, "amount") ?? 0;
        var currency = GetString(payment, "currency") ?? "INR";
        var method = GetString(payment, "method");

        if (string.IsNullOrWhiteSpace(razorpayOrderId) || string.IsNullOrWhiteSpace(paymentId))
        {
            _log.LogWarning("Razorpay authorized webhook is missing the order or payment id.");
            return Ok(new { received = true });
        }

        var info = await FindOrderByGatewayOrderAsync(razorpayOrderId);
        if (info is null)
        {
            _log.LogWarning("Razorpay authorized webhook for unknown order {RazorpayOrderId} ({PaymentId}) — ignored.",
                razorpayOrderId, paymentId);
            return Ok(new { received = true });
        }

        if (info.OrderStatus == "Cancelled")
        {
            _log.LogWarning(
                "Razorpay authorized webhook for cancelled/expired order {OrderRef} ({PaymentId}) — not capturing.",
                info.Ref, paymentId);
            return Ok(new { received = true });
        }

        if (info.PaymentStatus is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
            return Ok(new { received = true });

        var expectedPaise = RazorpayService.ToPaise(info.Total);
        if (amount != expectedPaise || !string.Equals(currency, "INR", StringComparison.OrdinalIgnoreCase))
        {
            _log.LogError(
                "Razorpay authorized amount mismatch for {OrderRef}: gateway {Amount} {Currency}, expected {Expected} INR. Not captured.",
                info.Ref, amount, currency, expectedPaise);
            return Ok(new { received = true });
        }

        var captured = await _razorpay.CapturePaymentAsync(paymentId, expectedPaise, "INR");
        if (captured is null)
        {
            // A concurrent verify may have captured it already — re-read before asking for a retry.
            var latest = await _razorpay.FetchPaymentAsync(paymentId);
            if (latest is { Captured: true })
            {
                var replay = await ApplyCapturedAsync(
                    info.Id, latest.Id, latest.Amount, latest.Currency, latest.Method, "authorized webhook replay");
                _log.LogInformation("Razorpay authorized webhook replay for {OrderRef}: {Outcome}.", info.Ref, replay.Outcome);
                return Ok(new { received = true });
            }

            _log.LogError("Razorpay capture failed for authorized payment {PaymentId} / order {OrderRef}; webhook will retry.",
                paymentId, info.Ref);
            return StatusCode(StatusCodes.Status500InternalServerError,
                new { message = "Capture failed; retry requested." });
        }

        if (!captured.Captured && captured.Status != "captured")
        {
            _log.LogError("Razorpay capture did not complete for payment {PaymentId} / order {OrderRef}.",
                paymentId, info.Ref);
            return StatusCode(StatusCodes.Status500InternalServerError,
                new { message = "Capture incomplete; retry requested." });
        }

        var result = await ApplyCapturedAsync(
            info.Id, captured.Id, captured.Amount, captured.Currency, captured.Method, "authorized webhook");
        _log.LogInformation("Razorpay authorized payment {PaymentId} for {OrderRef}: {Outcome}.",
            paymentId, info.Ref, result.Outcome);
        return Ok(new { received = true });
    }

    private async Task HandleFailedWebhookAsync(JsonElement payment)
    {
        var razorpayOrderId = GetString(payment, "order_id");
        var paymentId = GetString(payment, "id");

        if (string.IsNullOrWhiteSpace(razorpayOrderId) || string.IsNullOrWhiteSpace(paymentId))
        {
            _log.LogWarning("Razorpay failed webhook is missing the order or payment id.");
            return;
        }

        var info = await FindOrderByGatewayOrderAsync(razorpayOrderId);
        if (info is null)
        {
            _log.LogWarning("Razorpay failed webhook for unknown order {RazorpayOrderId} ({PaymentId}) — ignored.",
                razorpayOrderId, paymentId);
            return;
        }

        if (info.PaymentStatus is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
        {
            _log.LogWarning("Late Razorpay failure for already-{Status} order {OrderRef} ({PaymentId}) — ignored.",
                info.PaymentStatus, info.Ref, paymentId);
            return;
        }

        await MarkFailedAsync(info.Id, paymentId);
    }

    private async Task HandleRefundWebhookAsync(JsonElement refund)
    {
        var paymentId = GetString(refund, "payment_id");
        var refundId = GetString(refund, "id");
        var status = GetString(refund, "status");
        var amountPaise = GetLong(refund, "amount") ?? 0;

        if (!string.Equals(status, "processed", StringComparison.OrdinalIgnoreCase) ||
            string.IsNullOrWhiteSpace(paymentId) ||
            string.IsNullOrWhiteSpace(refundId))
        {
            _log.LogInformation("Razorpay refund {RefundId} ignored (status {Status}).", refundId, status);
            return;
        }

        var info = await _db.Payments.AsNoTracking()
            .Where(p => p.ProviderPaymentId == paymentId)
            .Select(p => new
            {
                p.OrderId,
                OrderRef = p.Order != null ? p.Order.Ref : ""
            })
            .SingleOrDefaultAsync();

        if (info is null)
        {
            _log.LogWarning("Razorpay refund {RefundId} for unknown payment {PaymentId} — ignored.",
                refundId, paymentId);
            return;
        }

        await using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            await OrderLock.LockAsync(_db, info.OrderId);
            _db.ChangeTracker.Clear();

            var order = await _db.Orders
                .Include(o => o.Items)
                .Include(o => o.Payment)
                .SingleOrDefaultAsync(o => o.Id == info.OrderId);
            var payment = order?.Payment;
            if (order is null || payment is null)
            {
                await tx.CommitAsync();
                return;
            }

            if (payment.Status == "Refunded")
            {
                await tx.CommitAsync();
                return;
            }

            // A webhook for a refund already recorded as final is a no-op.
            if (payment.ProviderRefundId == refundId &&
                payment.Status == "PartiallyRefunded")
            {
                await tx.CommitAsync();
                return;
            }

            // Fetch the authoritative cumulative refunded amount so partial refunds
            // add up correctly and duplicate webhooks can't double-count.
            var latest = await _razorpay.FetchPaymentAsync(paymentId);
            decimal cumulative;
            if (latest is { AmountRefunded: > 0 })
            {
                cumulative = latest.AmountRefunded / 100m;
            }
            else
            {
                var alreadyCounted = payment.ProviderRefundId == refundId &&
                                     payment.Status is "PartiallyRefunded" or "Refunded";
                cumulative = (payment.RefundedAmount ?? 0m) +
                             (alreadyCounted ? 0m : amountPaise / 100m);
            }

            payment.ProviderRefundId = refundId;
            payment.RefundedAt = DateTime.UtcNow;
            payment.RefundedAmount = Math.Clamp(decimal.Round(cumulative, 2), 0m, payment.Amount);
            payment.Status = payment.RefundedAmount >= payment.Amount - 0.01m
                ? "Refunded"
                : "PartiallyRefunded";

            // A cancelled order's stock is normally returned at cancellation time;
            // this covers a refund that arrives before that restock was recorded.
            if (payment.Status == "Refunded" && order.Status == "Cancelled")
                await _lifecycle.RestockInTransactionAsync(order);

            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            _log.LogInformation("Razorpay refund {RefundId} processed for order {OrderRef} ({PaymentId}); refunded ₹{Refunded:N2}.",
                refundId, order.Ref, paymentId, payment.RefundedAmount ?? 0m);
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    /// <summary>
    /// Shared by checkout verification and webhooks. Locks the order/payment rows,
    /// re-validates the amount/currency, refuses conflicting transactions and is
    /// replay-safe. Captured payment is committed before any email/refund side
    /// effects, so a cancelled order can never be stranded as paid without a refund
    /// attempt. Returns fresh post-processing statuses.
    /// </summary>
    private async Task<CapturedApplyResult> ApplyCapturedAsync(
        int orderId,
        string paymentId,
        long amountPaise,
        string currency,
        string? method,
        string source)
    {
        PaymentApplyOutcome outcome;
        string orderRef;
        string orderStatus;
        string paymentStatus;

        await using (var tx = await _db.Database.BeginTransactionAsync())
        {
            try
            {
                await OrderLock.LockAsync(_db, orderId);
                _db.ChangeTracker.Clear();

                var order = await _db.Orders
                    .Include(o => o.Items)
                    .Include(o => o.Payment)
                    .SingleOrDefaultAsync(o => o.Id == orderId);
                if (order?.Payment is null)
                {
                    await tx.CommitAsync();
                    return new CapturedApplyResult(
                        PaymentApplyOutcome.Conflict, "", "Unknown", "Unknown");
                }

                var payment = order.Payment;
                orderRef = order.Ref;
                orderStatus = order.Status;
                paymentStatus = payment.Status;

                // A duplicate capture must never reopen a payment that is already
                // paid or refunded. Without this guard a late webhook could turn a
                // RefundPending/Refunded payment back into Paid and trigger a second refund.
                if (payment.Status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
                {
                    outcome = string.Equals(payment.ProviderPaymentId, paymentId, StringComparison.Ordinal)
                        ? PaymentApplyOutcome.AlreadyPaid
                        : PaymentApplyOutcome.Conflict;

                    if (outcome == PaymentApplyOutcome.Conflict)
                    {
                        _log.LogError(
                            "{Source}: order {OrderRef} is already {Status} by {ExistingPaymentId}; ignoring {NewPaymentId}. Manual refund review required.",
                            source, order.Ref, payment.Status, payment.ProviderPaymentId, paymentId);
                    }

                    await tx.CommitAsync();
                }
                else
                {
                    var expectedPaise = RazorpayService.ToPaise(order.Total);
                    if (amountPaise != expectedPaise ||
                        !string.Equals(currency, "INR", StringComparison.OrdinalIgnoreCase))
                    {
                        _log.LogError(
                            "{Source}: amount/currency mismatch for {OrderRef} — gateway {Amount} {Currency}, expected {Expected} INR.",
                            source, order.Ref, amountPaise, currency, expectedPaise);

                        if (payment.Status != "Failed")
                        {
                            payment.Status = "Failed";
                            await _db.SaveChangesAsync();
                            paymentStatus = payment.Status;
                        }
                        await tx.CommitAsync();
                        return new CapturedApplyResult(
                            PaymentApplyOutcome.AmountMismatch, order.Ref, orderStatus, paymentStatus);
                    }

                    payment.ProviderPaymentId = paymentId;
                    payment.Status = "Paid";
                    payment.PaidAt ??= DateTime.UtcNow;
                    if (!string.IsNullOrWhiteSpace(method))
                        payment.Method = RazorpayService.NormalizeMethod(method);

                    await _db.SaveChangesAsync();
                    orderStatus = order.Status;
                    paymentStatus = payment.Status;
                    outcome = PaymentApplyOutcome.Applied;
                    await tx.CommitAsync();
                }
            }
            catch
            {
                await tx.RollbackAsync();
                throw;
            }
        }

        if (outcome is not (PaymentApplyOutcome.Applied or PaymentApplyOutcome.AlreadyPaid))
            return new CapturedApplyResult(outcome, orderRef, orderStatus, paymentStatus);

        // Post-commit side effects. The lock is released so the gateway refund call
        // does not block other order work; every helper re-locks and is idempotent.
        var fresh = await LoadFreshStateAsync(orderId);
        if (fresh.OrderStatus == "Cancelled")
        {
            if (fresh.PaymentStatus is "Paid" or "PartiallyRefunded")
            {
                _log.LogError(
                    "{Source}: payment {PaymentId} captured for CANCELLED order {OrderRef} — refunding.",
                    source, paymentId, orderRef);

                await _lifecycle.RestockAsync(orderId);
                var refund = await _lifecycle.RefundAsync(
                    orderId,
                    reason: $"Payment captured for cancelled order {orderRef}");

                if (!refund.Accepted && !refund.Pending)
                    _log.LogError("Automatic refund for cancelled order {OrderRef} failed: {Error}",
                        orderRef, refund.Error);
            }
        }
        else
        {
            // Idempotent: OrderEmailService claims the send atomically and returns
            // immediately if this capture already sent a confirmation.
            await _orderEmail.SendConfirmationAsync(orderRef);
        }

        fresh = await LoadFreshStateAsync(orderId);
        return new CapturedApplyResult(outcome, orderRef, fresh.OrderStatus, fresh.PaymentStatus);
    }

    private async Task<(string OrderStatus, string PaymentStatus)> LoadFreshStateAsync(int orderId)
    {
        var state = await _db.Orders.AsNoTracking()
            .Where(o => o.Id == orderId)
            .Select(o => new
            {
                o.Status,
                PaymentStatus = o.Payment != null ? o.Payment.Status : "Unknown"
            })
            .SingleAsync();
        return (state.Status, state.PaymentStatus);
    }

    private async Task MarkFailedAsync(int orderId, string paymentId)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            await OrderLock.LockAsync(_db, orderId);
            _db.ChangeTracker.Clear();

            var order = await _db.Orders
                .Include(o => o.Payment)
                .SingleOrDefaultAsync(o => o.Id == orderId);
            if (order?.Payment is null)
            {
                await tx.CommitAsync();
                return;
            }

            if (order.Payment.Status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
            {
                await tx.CommitAsync();
                return;
            }

            if (order.Payment.Status != "Failed")
            {
                order.Payment.Status = "Failed";
                await _db.SaveChangesAsync();
            }

            await tx.CommitAsync();
            _log.LogWarning("Razorpay payment {PaymentId} failed for order {OrderRef}.", paymentId, order.Ref);
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    private Task<OrderGatewayInfo?> FindOrderByGatewayOrderAsync(string razorpayOrderId) =>
        _db.Orders.AsNoTracking()
            .Where(o => o.Payment != null && o.Payment.ProviderOrderId == razorpayOrderId)
            .Select(o => new OrderGatewayInfo(
                o.Id,
                o.Ref,
                o.Total,
                o.Status,
                o.Payment != null ? o.Payment.Status : "Unknown",
                o.Payment != null ? o.Payment.ProviderPaymentId : null))
            .SingleOrDefaultAsync();

    private static JsonElement? Entity(JsonElement root, string container)
    {
        if (!root.TryGetProperty("payload", out var payload)) return null;
        if (!payload.TryGetProperty(container, out var wrapper)) return null;
        if (!wrapper.TryGetProperty("entity", out var entity)) return null;
        return entity;
    }

    private static string? GetString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String
            ? property.GetString()
            : null;

    private static long? GetLong(JsonElement element, string name) =>
        element.TryGetProperty(name, out var property) &&
        property.ValueKind == JsonValueKind.Number &&
        property.TryGetInt64(out var value)
            ? value
            : null;
}
