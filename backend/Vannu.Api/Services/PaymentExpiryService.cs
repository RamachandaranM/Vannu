using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;

namespace Vannu.Api.Services;

/// <summary>
/// Cancels online orders that never completed payment and restores their stock.
/// Each order is locked (order row then payment row) inside a transaction before
/// re-checking state, so it cannot race a capture webhook or checkout verify into
/// cancelling or restocking a paid order.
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
        var lifecycle = scope.ServiceProvider.GetRequiredService<OrderLifecycleService>();
        var cutoff = DateTime.UtcNow.AddMinutes(-expiryMinutes);

        var candidates = await db.Orders.AsNoTracking()
            .Where(o => o.Status == "Processing" &&
                        o.PlacedAt < cutoff &&
                        o.Payment != null &&
                        (o.Payment.Status == "Pending" || o.Payment.Status == "Failed"))
            .OrderBy(o => o.PlacedAt)
            .Select(o => new { o.Id, o.Ref })
            .Take(100)
            .ToListAsync(ct);

        foreach (var candidate in candidates)
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            try
            {
                await OrderLock.LockAsync(db, candidate.Id, ct);
                db.ChangeTracker.Clear();

                var order = await db.Orders
                    .Include(o => o.Items)
                    .Include(o => o.Payment)
                    .SingleOrDefaultAsync(o => o.Id == candidate.Id, ct);

                // Re-check under the lock: a capture webhook or verify call may
                // have moved this order forward since the candidate query.
                if (order is null ||
                    order.Status != "Processing" ||
                    order.Payment is null ||
                    order.Payment.Status is not ("Pending" or "Failed"))
                {
                    await tx.CommitAsync(ct);
                    continue;
                }

                order.Payment.Status = "Failed";
                order.Status = "Cancelled";
                await lifecycle.RestockInTransactionAsync(order, ct);
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);

                _log.LogInformation(
                    "Expired unpaid order {OrderRef} after {Minutes} minute(s); stock restored.",
                    order.Ref, expiryMinutes);
            }
            catch
            {
                await tx.RollbackAsync(ct);
                throw;
            }
        }
    }
}
