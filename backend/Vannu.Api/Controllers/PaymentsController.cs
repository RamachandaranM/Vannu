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

        var uid = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
        var order = await _db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .SingleOrDefaultAsync(o => o.Ref == req.OrderRef && o.UserId == uid);

        if (order?.Payment is null) return NotFound(new { message = "Order or payment not found." });
        if (order.Payment.ProviderOrderId != req.RazorpayOrderId)
            return BadRequest(new { message = "Payment does not belong to this order." });

        // Idempotent replay: the same successful callback may arrive more than once.
        if (order.Payment.Status == "Paid")
        {
            if (order.Payment.ProviderPaymentId == req.RazorpayPaymentId)
            {
                if (order.Status != "Cancelled")
                    await _orderEmail.SendConfirmationAsync(order.Ref);

                return Ok(new
                {
                    verified = true,
                    orderRef = order.Ref,
                    status = order.Status,
                    paymentStatus = order.Payment.Status
                });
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
                order.Ref, req.RazorpayOrderId, req.RazorpayPaymentId, payment.OrderId, payment.Id);
            return BadRequest(new { message = "Payment details don't match this order." });
        }

        if (payment.Status == "failed")
        {
            await MarkFailedAsync(order, payment.Id);
            return BadRequest(new { message = payment.ErrorDescription ?? "The payment failed at Razorpay." });
        }

        // Manual-capture Razorpay accounts authorize first; capture before marking paid.
        if (!payment.Captured && payment.Status == "authorized")
        {
            var expectedPaise = RazorpayService.ToPaise(order.Total);
            var captured = await _razorpay.CapturePaymentAsync(payment.Id, expectedPaise, "INR");
            if (captured is null)
            {
                _log.LogError("Razorpay capture failed for order {OrderRef} / payment {PaymentId}.",
                    order.Ref, payment.Id);
                return StatusCode(StatusCodes.Status502BadGateway,
                    new { message = "Payment was authorized but could not be captured. Please contact support." });
            }
            payment = captured;

            if (payment.OrderId != req.RazorpayOrderId)
            {
                _log.LogError("Razorpay capture returned order {ActualOrder} for {OrderRef}; expected {ExpectedOrder}.",
                    payment.OrderId, order.Ref, req.RazorpayOrderId);
                return StatusCode(StatusCodes.Status502BadGateway,
                    new { message = "Payment capture returned an unexpected order. Please contact support." });
            }
        }

        if (!payment.Captured && payment.Status != "captured")
            return Conflict(new { message = "Payment is not captured yet. Please retry in a moment." });

        var outcome = await ApplyCapturedAsync(
            order, payment.Id, payment.Amount, payment.Currency, payment.Method, "checkout verify");

        if ((outcome is PaymentApplyOutcome.Applied or PaymentApplyOutcome.AlreadyPaid) &&
            order.Status == "Cancelled")
        {
            return Ok(new
            {
                verified = true,
                orderRef = order.Ref,
                status = order.Status,
                paymentStatus = order.Payment.Status,
                refundPending = order.Payment.Status == "RefundPending"
            });
        }

        return outcome switch
        {
            PaymentApplyOutcome.Applied or PaymentApplyOutcome.AlreadyPaid =>
                Ok(new { verified = true, orderRef = order.Ref, status = order.Payment.Status }),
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

        var order = await FindOrderByGatewayOrderAsync(razorpayOrderId);
        if (order?.Payment is null)
        {
            _log.LogWarning("Razorpay captured webhook for unknown order {RazorpayOrderId} ({PaymentId}) — ignored.",
                razorpayOrderId, paymentId);
            return;
        }

        var outcome = await ApplyCapturedAsync(
            order, paymentId, amount, currency, method, "payment webhook");
        _log.LogInformation("Razorpay captured webhook {PaymentId} for {OrderRef}: {Outcome}.",
            paymentId, order.Ref, outcome);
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

        var order = await FindOrderByGatewayOrderAsync(razorpayOrderId);
        if (order?.Payment is null)
        {
            _log.LogWarning("Razorpay authorized webhook for unknown order {RazorpayOrderId} ({PaymentId}) — ignored.",
                razorpayOrderId, paymentId);
            return Ok(new { received = true });
        }

        if (order.Payment.Status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
            return Ok(new { received = true });

        var expectedPaise = RazorpayService.ToPaise(order.Total);
        if (amount != expectedPaise || !string.Equals(currency, "INR", StringComparison.OrdinalIgnoreCase))
        {
            _log.LogError(
                "Razorpay authorized amount mismatch for {OrderRef}: gateway {Amount} {Currency}, expected {Expected} INR. Not captured.",
                order.Ref, amount, currency, expectedPaise);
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
                    order, latest.Id, latest.Amount, latest.Currency, latest.Method, "authorized webhook replay");
                _log.LogInformation("Razorpay authorized webhook replay for {OrderRef}: {Outcome}.", order.Ref, replay);
                return Ok(new { received = true });
            }

            _log.LogError("Razorpay capture failed for authorized payment {PaymentId} / order {OrderRef}; webhook will retry.",
                paymentId, order.Ref);
            return StatusCode(StatusCodes.Status500InternalServerError,
                new { message = "Capture failed; retry requested." });
        }

        if (!captured.Captured && captured.Status != "captured")
        {
            _log.LogError("Razorpay capture did not complete for payment {PaymentId} / order {OrderRef}.",
                paymentId, order.Ref);
            return StatusCode(StatusCodes.Status500InternalServerError,
                new { message = "Capture incomplete; retry requested." });
        }

        var outcome = await ApplyCapturedAsync(
            order, captured.Id, captured.Amount, captured.Currency, captured.Method, "authorized webhook");
        _log.LogInformation("Razorpay authorized payment {PaymentId} for {OrderRef}: {Outcome}.",
            paymentId, order.Ref, outcome);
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

        var order = await FindOrderByGatewayOrderAsync(razorpayOrderId);
        if (order?.Payment is null)
        {
            _log.LogWarning("Razorpay failed webhook for unknown order {RazorpayOrderId} ({PaymentId}) — ignored.",
                razorpayOrderId, paymentId);
            return;
        }

        if (order.Payment.Status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
        {
            _log.LogWarning("Late Razorpay failure for already-{Status} order {OrderRef} ({PaymentId}) — ignored.",
                order.Payment.Status, order.Ref, paymentId);
            return;
        }

        if (order.Payment.Status != "Failed")
        {
            order.Payment.Status = "Failed";
            await _db.SaveChangesAsync();
        }

        _log.LogInformation("Razorpay payment {PaymentId} failed for order {OrderRef}.", paymentId, order.Ref);
    }

    private async Task HandleRefundWebhookAsync(JsonElement refund)
    {
        var paymentId = GetString(refund, "payment_id");
        var refundId = GetString(refund, "id");
        var status = GetString(refund, "status");
        var amountPaise = GetLong(refund, "amount") ?? 0;

        if (!string.Equals(status, "processed", StringComparison.OrdinalIgnoreCase) ||
            string.IsNullOrWhiteSpace(paymentId))
        {
            _log.LogInformation("Razorpay refund {RefundId} ignored (status {Status}).", refundId, status);
            return;
        }

        var payment = await _db.Payments
            .Include(p => p.Order).ThenInclude(o => o!.Items)
            .SingleOrDefaultAsync(p => p.ProviderPaymentId == paymentId);

        if (payment is null)
        {
            _log.LogWarning("Razorpay refund {RefundId} for unknown payment {PaymentId} — ignored.",
                refundId, paymentId);
            return;
        }

        if (payment.Status == "Refunded") return;

        // A webhook for the refund the service already recorded is a no-op.
        if (payment.ProviderRefundId == refundId &&
            payment.Status is "PartiallyRefunded")
            return;

        // Fetch the authoritative cumulative refunded amount so partial refunds
        // add up correctly and duplicate webhooks can't double-count.
        var latest = await _razorpay.FetchPaymentAsync(paymentId);
        var cumulative = latest is { AmountRefunded: > 0 }
            ? latest.AmountRefunded / 100m
            : (payment.RefundedAmount ?? 0m) + amountPaise / 100m;

        payment.ProviderRefundId = refundId;
        payment.RefundedAt = DateTime.UtcNow;
        payment.RefundedAmount = Math.Clamp(cumulative, 0m, payment.Amount);
        payment.Status = payment.RefundedAmount >= payment.Amount - 0.01m
            ? "Refunded"
            : "PartiallyRefunded";

        // A cancelled order's stock is normally returned at cancellation time;
        // this covers a refund that arrives before that restock was recorded.
        if (payment.Status == "Refunded" && payment.Order is { Status: "Cancelled" } order)
            await _lifecycle.RestockAsync(order);

        await _db.SaveChangesAsync();
        _log.LogInformation("Razorpay refund {RefundId} processed for order {OrderRef} ({PaymentId}).",
            refundId, payment.Order?.Ref, paymentId);
    }

    /// <summary>Shared by checkout verification and webhooks. Re-validates the
    /// amount/currency, refuses conflicting transactions and is replay-safe.</summary>
    private async Task<PaymentApplyOutcome> ApplyCapturedAsync(
        Order order,
        string paymentId,
        long amountPaise,
        string currency,
        string? method,
        string source)
    {
        var payment = order.Payment!;

        // A duplicate capture must never reopen a payment that is already paid
        // or refunded. Without this guard a late webhook could turn a
        // RefundPending/Refunded payment back into Paid and trigger a second refund.
        if (payment.Status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
        {
            if (string.Equals(payment.ProviderPaymentId, paymentId, StringComparison.Ordinal))
                return PaymentApplyOutcome.AlreadyPaid;

            _log.LogError(
                "{Source}: order {OrderRef} is already {Status} by {ExistingPaymentId}; ignoring {NewPaymentId}. Manual refund review required.",
                source, order.Ref, payment.Status, payment.ProviderPaymentId, paymentId);
            return PaymentApplyOutcome.Conflict;
        }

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
            }
            return PaymentApplyOutcome.AmountMismatch;
        }

        payment.ProviderPaymentId = paymentId;
        payment.Status = "Paid";
        payment.PaidAt ??= DateTime.UtcNow;
        if (!string.IsNullOrWhiteSpace(method))
            payment.Method = RazorpayService.NormalizeMethod(method);

        await _db.SaveChangesAsync();

        if (order.Status == "Cancelled")
        {
            _log.LogError(
                "{Source}: payment {PaymentId} captured for CANCELLED order {OrderRef} — refunding.",
                source, paymentId, order.Ref);

            await _lifecycle.RestockAsync(order);
            var refund = await _lifecycle.RefundAsync(
                order,
                reason: $"Payment captured after order {order.Ref} was cancelled");

            if (!refund.Accepted && !refund.Pending)
                _log.LogError("Automatic refund for cancelled order {OrderRef} failed: {Error}",
                    order.Ref, refund.Error);
        }
        else
        {
            await _orderEmail.SendConfirmationAsync(order.Ref);
        }

        return PaymentApplyOutcome.Applied;
    }

    private async Task MarkFailedAsync(Order order, string paymentId)
    {
        if (order.Payment is null ||
            order.Payment.Status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded")
            return;

        order.Payment.Status = "Failed";
        await _db.SaveChangesAsync();
        _log.LogWarning("Razorpay payment {PaymentId} failed for order {OrderRef}.", paymentId, order.Ref);
    }

    private Task<Order?> FindOrderByGatewayOrderAsync(string razorpayOrderId) =>
        _db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .SingleOrDefaultAsync(o => o.Payment != null && o.Payment.ProviderOrderId == razorpayOrderId);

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
