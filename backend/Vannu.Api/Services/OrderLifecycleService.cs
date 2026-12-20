using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Models;

namespace Vannu.Api.Services;

public sealed record RefundOutcome(bool Accepted, bool Pending, string? Error);

/// <summary>
/// Shared order lifecycle operations. Every state change takes the same
/// per-order database locks (order row, then payment row) inside a transaction,
/// so cancellation, expiry, checkout verification, webhooks, admin changes and
/// refunds are serialised instead of racing on stale entity reads.
/// </summary>
public sealed class OrderLifecycleService
{
    private const decimal MoneyTolerance = 0.01m;

    private readonly AppDbContext _db;
    private readonly RazorpayService _razorpay;
    private readonly ILogger<OrderLifecycleService> _log;

    public OrderLifecycleService(
        AppDbContext db,
        RazorpayService razorpay,
        ILogger<OrderLifecycleService> log)
    {
        _db = db;
        _razorpay = razorpay;
        _log = log;
    }

    /// <summary>
    /// Returns reserved stock to the catalog exactly once. Callers already inside
    /// an order-locked transaction use this method and then SaveChanges/commit.
    /// The caller must have loaded the order's Items (or they are queried here).
    /// </summary>
    public async Task<bool> RestockInTransactionAsync(Order order, CancellationToken ct = default)
    {
        if (order.StockRestored) return false;

        order.StockRestored = true;

        var items = order.Items.Count > 0
            ? order.Items.Select(i => new { i.ProductId, i.Qty }).ToList()
            : await _db.OrderItems.AsNoTracking()
                .Where(i => i.OrderId == order.Id)
                .Select(i => new { i.ProductId, i.Qty })
                .ToListAsync(ct);

        foreach (var item in items)
        {
            await _db.Products
                .Where(p => p.Id == item.ProductId)
                .ExecuteUpdateAsync(
                    s => s.SetProperty(p => p.Stock, p => p.Stock + item.Qty), ct);
        }

        _log.LogInformation("Restocked {Count} line(s) for order {OrderRef}.", items.Count, order.Ref);
        return true;
    }

    /// <summary>Standalone restock used when a lifecycle path has already
    /// committed its cancellation and only needs to ensure stock was returned.</summary>
    public async Task<bool> RestockAsync(int orderId, CancellationToken ct = default)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        try
        {
            await OrderLock.LockAsync(_db, orderId, ct);
            _db.ChangeTracker.Clear();

            var order = await _db.Orders
                .Include(o => o.Items)
                .SingleOrDefaultAsync(o => o.Id == orderId, ct);
            if (order is null)
            {
                await tx.CommitAsync(ct);
                return false;
            }

            var restored = await RestockInTransactionAsync(order, ct);
            if (restored) await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return restored;
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    /// <summary>
    /// Refunds a captured payment through Razorpay, fully by default or for the
    /// supplied rupee amount. The order/payment rows stay locked from the claim
    /// through the gateway call, so two concurrent callers can never issue two
    /// refunds for the same order. If the gateway outcome is ambiguous, the state
    /// is left RefundPending and is reconciled from Razorpay's refund list by the
    /// background reconciler or the next admin retry.
    /// </summary>
    public async Task<RefundOutcome> RefundAsync(
        int orderId,
        decimal? amountRupees = null,
        string? reason = null,
        CancellationToken ct = default)
    {
        if (!_razorpay.IsConfigured)
            return new(false, false, "Online payments aren't configured right now.");

        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        try
        {
            await OrderLock.LockAsync(_db, orderId, ct);
            _db.ChangeTracker.Clear();

            var order = await _db.Orders
                .Include(o => o.Items)
                .Include(o => o.Payment)
                .SingleOrDefaultAsync(o => o.Id == orderId, ct);

            if (order?.Payment is null)
            {
                await tx.CommitAsync(ct);
                return new(false, false, "This order has no payment record.");
            }

            var payment = order.Payment;
            if (payment.Status == "Refunded")
            {
                await tx.CommitAsync(ct);
                return new(true, false, null);
            }

            var confirmedBefore = decimal.Round(payment.RefundedAmount ?? 0m, 2);

            if (payment.Status == "RefundPending")
            {
                var reconciled = await ReconcileLockedAsync(order, ct);
                if (!reconciled)
                {
                    await tx.CommitAsync(ct);
                    return new(false, true,
                        "The refund is still pending reconciliation with Razorpay.");
                }

                var confirmedAfter = decimal.Round(payment.RefundedAmount ?? 0m, 2);

                if (payment.Status == "RefundPending")
                {
                    await _db.SaveChangesAsync(ct);
                    await tx.CommitAsync(ct);
                    _log.LogInformation(
                        "Refund for order {OrderRef} is still pending at Razorpay ({RefundId}).",
                        order.Ref, payment.ProviderRefundId);
                    return new(true, true, null);
                }

                if (payment.Status == "Refunded" ||
                    confirmedAfter > confirmedBefore + 0.001m)
                {
                    await _db.SaveChangesAsync(ct);
                    await tx.CommitAsync(ct);
                    _log.LogInformation(
                        "Reconciled prior refund for order {OrderRef}; payment is now {Status} (₹{Refunded:N2}).",
                        order.Ref, payment.Status, payment.RefundedAmount ?? 0m);
                    // The prior attempt actually succeeded; don't auto-issue a second one.
                    return new(true, false, null);
                }

                // Reconcile found no processed or pending refund (the previous call
                // was rejected/failed); the status is back to Paid/PartiallyRefunded
                // and this request may safely try again.
            }

            if (payment.Status is not ("Paid" or "PartiallyRefunded"))
            {
                await tx.CommitAsync(ct);
                return new(false, false,
                    $"A payment in status '{payment.Status}' can't be refunded.");
            }

            if (string.IsNullOrWhiteSpace(payment.ProviderPaymentId))
            {
                await tx.CommitAsync(ct);
                return new(false, false, "No Razorpay payment reference is stored for this payment.");
            }

            var alreadyRefunded = decimal.Round(payment.RefundedAmount ?? 0m, 2);
            var remaining = decimal.Round(payment.Amount - alreadyRefunded, 2);
            if (remaining <= 0)
            {
                payment.Status = "Refunded";
                payment.RefundedAt ??= DateTime.UtcNow;
                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                return new(true, false, null);
            }

            var requested = amountRupees is null
                ? remaining
                : decimal.Round(amountRupees.Value, 2);
            if (requested < 0.01m || requested > remaining)
            {
                await tx.CommitAsync(ct);
                return new(false, false,
                    $"Refund amount must be between ₹0.01 and ₹{remaining:N2}.");
            }

            // Claim the pending attempt while holding the order/payment locks. The
            // RefundedAmount is NOT increased until Razorpay confirms a processed
            // refund; a pending attempt is represented only by RefundPending.
            payment.Status = "RefundPending";
            payment.ProviderRefundId = null;
            await _db.SaveChangesAsync(ct);

            var refund = await _razorpay.RefundPaymentAsync(
                payment.ProviderPaymentId, RazorpayService.ToPaise(requested), reason, ct);

            if (refund is null)
            {
                // The request may have reached Razorpay before a timeout. Reconcile
                // from the refund list before deciding whether the claim can clear.
                var reconciled = await ReconcileLockedAsync(order, ct);
                if (!reconciled)
                {
                    await _db.SaveChangesAsync(ct);
                    await tx.CommitAsync(ct);
                    _log.LogError(
                        "Refund request failed for order {OrderRef} ({PaymentId}); left RefundPending for reconciliation.",
                        order.Ref, payment.ProviderPaymentId);
                    return new(false, true,
                        "The refund could not be confirmed. It is marked pending for reconciliation.");
                }

                var confirmedAfter = decimal.Round(payment.RefundedAmount ?? 0m, 2);
                if (payment.Status == "RefundPending")
                {
                    await _db.SaveChangesAsync(ct);
                    await tx.CommitAsync(ct);
                    _log.LogWarning(
                        "Refund request for order {OrderRef} is pending at Razorpay ({RefundId}).",
                        order.Ref, payment.ProviderRefundId);
                    return new(true, true, null);
                }

                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);

                if (confirmedAfter > alreadyRefunded + 0.001m)
                {
                    _log.LogInformation(
                        "Refund for order {OrderRef} was found processed during reconciliation; payment is {Status}.",
                        order.Ref, payment.Status);
                    return new(true, false, null);
                }

                _log.LogError(
                    "Razorpay did not accept the refund for order {OrderRef}; state restored to {Status}.",
                    order.Ref, payment.Status);
                return new(false, false, "Razorpay did not accept the refund. Please retry.");
            }

            if (string.Equals(refund.Status, "processed", StringComparison.OrdinalIgnoreCase))
            {
                var newAmount = Math.Clamp(
                    decimal.Round(alreadyRefunded + refund.Amount / 100m, 2),
                    0m, payment.Amount);

                payment.ProviderRefundId = refund.Id;
                payment.RefundedAt = DateTime.UtcNow;
                payment.RefundedAmount = newAmount;
                payment.Status = newAmount >= payment.Amount - MoneyTolerance
                    ? "Refunded"
                    : "PartiallyRefunded";

                if (payment.Status == "Refunded" && order.Status == "Cancelled")
                    await RestockInTransactionAsync(order, ct);

                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);

                _log.LogInformation(
                    "Refund {RefundId} for order {OrderRef}: ₹{Amount:N2} processed; payment is {Status} (₹{Refunded:N2} refunded).",
                    refund.Id, order.Ref, refund.Amount / 100m, payment.Status,
                    payment.RefundedAmount ?? 0m);
                return new(true, false, null);
            }

            // Razorpay accepted the request but it is still pending/created.
            // Do not count it as refunded until it is processed.
            if (string.Equals(refund.Status, "failed", StringComparison.OrdinalIgnoreCase))
            {
                payment.Status = alreadyRefunded > 0m ? "PartiallyRefunded" : "Paid";
                payment.ProviderRefundId = null;
                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                _log.LogError(
                    "Razorpay refund {RefundId} for order {OrderRef} failed immediately.",
                    refund.Id, order.Ref);
                return new(false, false, "Razorpay rejected the refund. Please retry.");
            }

            payment.ProviderRefundId = refund.Id;
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            _log.LogInformation(
                "Refund {RefundId} for order {OrderRef}: ₹{Amount:N2} is {Status} at Razorpay.",
                refund.Id, order.Ref, refund.Amount / 100m, refund.Status);
            return new(true, true, null);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    /// <summary>
    /// Reconciles one RefundPending payment against Razorpay's current refund
    /// list (authoritative processed/pending/failed states). Returns a result with
    /// Pending=true if a refund is still in flight, or Accepted=false/Pending=false
    /// if the payment is not in a reconcilable state.
    /// </summary>
    public async Task<RefundOutcome> ReconcileRefundAsync(
        int paymentId,
        CancellationToken ct = default)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        try
        {
            var orderId = await _db.Payments.AsNoTracking()
                .Where(p => p.Id == paymentId)
                .Select(p => (int?)p.OrderId)
                .SingleOrDefaultAsync(ct);
            if (orderId is null)
            {
                await tx.CommitAsync(ct);
                return new(false, false, "Payment not found.");
            }

            await OrderLock.LockAsync(_db, orderId.Value, ct);
            _db.ChangeTracker.Clear();

            var order = await _db.Orders
                .Include(o => o.Items)
                .Include(o => o.Payment)
                .SingleOrDefaultAsync(o => o.Id == orderId.Value, ct);
            if (order?.Payment is null)
            {
                await tx.CommitAsync(ct);
                return new(false, false, "Payment not found.");
            }

            var payment = order.Payment;
            if (payment.Status != "RefundPending")
            {
                await tx.CommitAsync(ct);
                return new(true, payment.Status is "RefundPending", null);
            }

            var reconciled = await ReconcileLockedAsync(order, ct);
            if (!reconciled)
            {
                await tx.CommitAsync(ct);
                return new(false, true, "Razorpay refund lookup failed; will retry.");
            }

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return new(true, payment.Status == "RefundPending", null);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
    }

    /// <summary>
    /// Applies Razorpay's authoritative refund list to a locked RefundPending
    /// payment. Only processed refunds count toward RefundedAmount. If no refund is
    /// pending and nothing new was processed, the payment returns to Paid or
    /// PartiallyRefunded so a retry is possible.
    /// </summary>
    private async Task<bool> ReconcileLockedAsync(Order order, CancellationToken ct)
    {
        var payment = order.Payment!;
        if (string.IsNullOrWhiteSpace(payment.ProviderPaymentId))
            return true;

        var refunds = await _razorpay.FetchRefundsAsync(payment.ProviderPaymentId, ct);
        if (refunds is null) return false;

        var processed = refunds
            .Where(r => string.Equals(r.Status, "processed", StringComparison.OrdinalIgnoreCase))
            .ToList();
        var pending = refunds
            .Where(r => !string.Equals(r.Status, "processed", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(r.Status, "failed", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var processedAmount = Math.Clamp(
            processed.Sum(r => r.Amount) / 100m, 0m, payment.Amount);
        payment.RefundedAmount = decimal.Round(processedAmount, 2);

        if (pending.Count > 0)
        {
            payment.Status = "RefundPending";
            payment.ProviderRefundId = pending[0].Id;
            _log.LogInformation(
                "Reconciliation kept order {OrderRef} RefundPending ({RefundId}); confirmed ₹{Confirmed:N2}.",
                order.Ref, payment.ProviderRefundId, payment.RefundedAmount ?? 0m);
            return true;
        }

        if (processed.Count == 0)
        {
            payment.Status = "Paid";
            payment.ProviderRefundId = null;
            payment.RefundedAt = null;
            payment.RefundedAmount = 0m;
            _log.LogInformation(
                "Reconciliation found no refund at Razorpay for order {OrderRef}; restored Paid.",
                order.Ref);
            return true;
        }

        var lastProcessed = processed[^1];
        payment.ProviderRefundId = lastProcessed.Id;
        payment.RefundedAt ??= DateTime.UtcNow;
        payment.RefundedAmount = decimal.Round(processedAmount, 2);
        payment.Status = (payment.RefundedAmount ?? 0m) >= payment.Amount - MoneyTolerance
            ? "Refunded"
            : "PartiallyRefunded";

        if (payment.Status == "Refunded" && order.Status == "Cancelled")
            await RestockInTransactionAsync(order, ct);

        _log.LogInformation(
            "Reconciliation set order {OrderRef} to {Status} (₹{Refunded:N2} processed refunds).",
            order.Ref, payment.Status, payment.RefundedAmount ?? 0m);
        return true;
    }
}
