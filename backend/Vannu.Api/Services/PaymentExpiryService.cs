using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;

namespace Vannu.Api.Services;

/// <summary>
/// Cancels online orders that never completed payment and restores their stock.
/// Without this, an abandoned Razorpay checkout would hold inventory forever.
/// The conditional updates make the sweep safe when a verify call or webhook
/// marks the same payment paid at the same moment.
/// </summary>
public sealed class PaymentExpiryService : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IConfiguration _cfg;
    private readonly ILogger<PaymentExpiryService> _log;

    public PaymentExpiryService(
        IServiceScopeFactory scopeFactory,
        IConfiguration cfg,
        ILogger<PaymentExpiryService> log)
    {
        _scopeFactory = scopeFactory;
        _cfg = cfg;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var expiryMinutes = Math.Max(1, _cfg.GetValue("Razorpay:OrderExpiryMinutes", 30));
        var sweepSeconds = Math.Clamp(_cfg.GetValue("Razorpay:ExpirySweepSeconds", 300), 10, 3600);

        _log.LogInformation(
            "Unpaid online orders expire after {Minutes} minute(s); sweeping every {Seconds} second(s).",
            expiryMinutes, sweepSeconds);

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(sweepSeconds));

        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await ExpireAsync(expiryMinutes, stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Unpaid-order expiry sweep failed.");
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal shutdown.
        }
    }

    private async Task ExpireAsync(int expiryMinutes, CancellationToken ct)
    {
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var cutoff = DateTime.UtcNow.AddMinutes(-expiryMinutes);

        var candidates = await db.Orders.AsNoTracking()
            .Where(o => o.Status == "Processing" &&
                        o.PlacedAt < cutoff &&
                        o.Payment != null &&
                        o.Payment.Status == "Pending")
            .OrderBy(o => o.PlacedAt)
            .Select(o => new { o.Id, o.Ref })
            .Take(100)
            .ToListAsync(ct);

        foreach (var candidate in candidates)
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);

            // Only fail the payment if it is still pending — a webhook/verify may
            // have marked it paid between the query above and this update.
            var paymentUpdated = await db.Payments
                .Where(p => p.OrderId == candidate.Id && p.Status == "Pending")
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.Status, "Failed"), ct);

            if (paymentUpdated == 0)
            {
                await tx.RollbackAsync(ct);
                continue;
            }

            // Same guard for the order: a customer/admin may have changed it.
            var orderUpdated = await db.Orders
                .Where(o => o.Id == candidate.Id && o.Status == "Processing" && !o.StockRestored)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(o => o.Status, "Cancelled")
                    .SetProperty(o => o.StockRestored, true), ct);

            if (orderUpdated == 0)
            {
                await tx.RollbackAsync(ct);
                continue;
            }

            var items = await db.OrderItems.AsNoTracking()
                .Where(i => i.OrderId == candidate.Id)
                .Select(i => new { i.ProductId, i.Qty })
                .ToListAsync(ct);

            foreach (var item in items)
            {
                await db.Products
                    .Where(p => p.Id == item.ProductId)
                    .ExecuteUpdateAsync(
                        s => s.SetProperty(p => p.Stock, p => p.Stock + item.Qty), ct);
            }

            await tx.CommitAsync(ct);
            _log.LogInformation(
                "Expired unpaid order {OrderRef} after {Minutes} minute(s); stock restored.",
                candidate.Ref, expiryMinutes);
        }
    }
}
