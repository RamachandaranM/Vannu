using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Models;

namespace Vannu.Api.Services;

public sealed record RefundOutcome(bool Accepted, bool Pending, string? Error);

/// <summary>
/// Shared order lifecycle operations. Every method is idempotent so the customer
/// cancel endpoint, admin actions, payment webhook and expiry sweep can race
/// without double-restocking or double-refunding.
/// </summary>
public sealed class OrderLifecycleService
{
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
    /// Returns reserved stock to the catalog exactly once. The flag is claimed
    /// with a conditional UPDATE, so a concurrent cancel/expiry/refund can't
    /// add the same units twice. Returns true when this call did the restock.
    /// </summary>
    public async Task<bool> RestockAsync(Order order, CancellationToken ct = default)
    {
        if (order.StockRestored) return false;

        var claimed = await _db.Orders
            .Where(o => o.Id == order.Id && !o.StockRestored)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.StockRestored, true), ct);

        if (claimed == 0)
        {
            order.StockRestored = true; // another path already returned the stock
            return false;
        }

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

        order.StockRestored = true;
        _log.LogInformation("Restocked {Count} line(s) for order {OrderRef}.", items.Count, order.Ref);
        return true;
    }

    /// <summary>
    /// Refunds a captured payment through Razorpay, fully by default or for the
    /// supplied rupee amount. The payment is claimed (Paid → RefundPending) before
    /// the gateway call, so two concurrent callers can't issue two refunds.
    /// A gateway timeout leaves the payment in RefundPending for the refund webhook
    /// or an admin to reconcile.
    /// </summary>
    public async Task<RefundOutcome> RefundAsync(
        Order order,
        decimal? amountRupees = null,
        string? reason = null,
        CancellationToken ct = default)
    {
        var payment = order.Payment;
        if (payment is null) return new(false, false, "This order has no payment record.");
        if (payment.Status == "Refunded") return new(true, false, null);
        if (payment.Status is not ("Paid" or "PartiallyRefunded"))
            return new(false, false, $"A payment in status '{payment.Status}' can't be refunded.");
        if (string.IsNullOrWhiteSpace(payment.ProviderPaymentId))
            return new(false, true, "No Razorpay payment reference is stored; the refund is pending.");

        var alreadyRefunded = payment.RefundedAmount ?? 0m;
        var remaining = decimal.Round(payment.Amount - alreadyRefunded, 2);
        if (remaining <= 0) return new(true, false, null);

        var requested = amountRupees is null ? remaining : decimal.Round(amountRupees.Value, 2);
        if (requested <= 0 || requested > remaining)
        {
            return new(false, false,
                $"Refund amount must be between ₹0.01 and ₹{remaining:N2}.");
        }

        // Claim the payment atomically. A second cancel/refund request sees
        // RefundPending and stops before calling Razorpay.
        var claimed = await _db.Payments
            .Where(p => p.Id == payment.Id &&
                        (p.Status == "Paid" || p.Status == "PartiallyRefunded"))
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.Status, "RefundPending"), ct);

        if (claimed == 0)
        {
            _log.LogWarning(
                "Refund for order {OrderRef} skipped — payment is already {Status}.",
                order.Ref, payment.Status);
            return new(false, true, "A refund for this payment is already in progress.");
        }

        payment.Status = "RefundPending";
        var refund = await _razorpay.RefundPaymentAsync(
            payment.ProviderPaymentId,
            RazorpayService.ToPaise(requested),
            reason,
            ct);

        if (refund is null)
        {
            // Keep RefundPending: the request may have reached Razorpay before the
            // timeout, and the refund.processed webhook will finalise it.
            await _db.SaveChangesAsync(ct);
            _log.LogError(
                "Refund request failed for order {OrderRef} ({PaymentId}); left RefundPending.",
                order.Ref, payment.ProviderPaymentId);
            return new(false, true, "The refund could not be confirmed. It is marked pending for reconciliation.");
        }

        payment.ProviderRefundId = refund.Id;
        payment.RefundedAt = DateTime.UtcNow;
        payment.RefundedAmount = alreadyRefunded + refund.Amount / 100m;
        payment.Status = payment.RefundedAmount >= payment.Amount - 0.01m
            ? string.Equals(refund.Status, "processed", StringComparison.OrdinalIgnoreCase)
                ? "Refunded"
                : "RefundPending"
            : "PartiallyRefunded";

        await _db.SaveChangesAsync(ct);
        _log.LogInformation(
            "Refund {RefundId} for order {OrderRef}: ₹{Amount:N2} ({Status}).",
            refund.Id, order.Ref, refund.Amount / 100m, payment.Status);

        return new(true, payment.Status == "RefundPending", null);
    }
}
