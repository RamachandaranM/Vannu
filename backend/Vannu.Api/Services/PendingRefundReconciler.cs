using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;

namespace Vannu.Api.Services;

/// <summary>
/// Periodically reconciles payments left in RefundPending by a gateway timeout,
/// rejected request or missed webhook, using Razorpay's refund list as the source
/// of truth. For cancelled orders it retries the refund once a previous attempt is
/// confirmed failed, so a failed refund is never a dead end.
/// </summary>
public sealed class PendingRefundReconciler : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IConfiguration _cfg;
    private readonly ILogger<PendingRefundReconciler> _log;

    public PendingRefundReconciler(
        IServiceScopeFactory scopeFactory,
        IConfiguration cfg,
        ILogger<PendingRefundReconciler> log)
    {
        _scopeFactory = scopeFactory;
        _cfg = cfg;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var seconds = Math.Clamp(
            _cfg.GetValue("Razorpay:RefundReconcileSeconds", 120), 30, 3600);

        _log.LogInformation(
            "Pending refund reconciliation runs every {Seconds} second(s).", seconds);

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(seconds));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await RunAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Pending refund reconciliation sweep failed.");
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal shutdown.
        }
    }

    private async Task RunAsync(CancellationToken ct)
    {
        List<int> ids;
        using (var scope = _scopeFactory.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            ids = await db.Payments.AsNoTracking()
                .Where(p => p.Status == "RefundPending" ||
                            ((p.Status == "Paid" || p.Status == "PartiallyRefunded") &&
                             p.Order != null && p.Order.Status == "Cancelled"))
                .OrderBy(p => p.Id)
                .Select(p => p.Id)
                .Take(25)
                .ToListAsync(ct);
        }

        foreach (var paymentId in ids)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var lifecycle = scope.ServiceProvider.GetRequiredService<OrderLifecycleService>();

                var beforeStatus = await db.Payments.AsNoTracking()
                    .Where(p => p.Id == paymentId)
                    .Select(p => p.Status)
                    .SingleOrDefaultAsync(ct);

                if (beforeStatus == "RefundPending")
                {
                    var outcome = await lifecycle.ReconcileRefundAsync(paymentId, ct);
                    if (outcome.Pending) continue;
                }

                // This also repairs any crash window where an order was committed
                // as Cancelled while still holding a captured payment.
                var state = await db.Payments.AsNoTracking()
                    .Where(p => p.Id == paymentId)
                    .Select(p => new
                    {
                        p.Status,
                        p.OrderId,
                        OrderStatus = p.Order != null ? p.Order.Status : null
                    })
                    .SingleOrDefaultAsync(ct);

                if (state is { OrderStatus: "Cancelled", Status: "Paid" or "PartiallyRefunded" })
                {
                    _log.LogWarning(
                        "Retrying refund for cancelled order #{OrderId} (payment was {Status}).",
                        state.OrderId, state.Status);

                    await lifecycle.RefundAsync(
                        state.OrderId,
                        reason: "Automatic refund retry for cancelled order",
                        ct: ct);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Pending refund reconciliation failed for payment {PaymentId}.", paymentId);
            }
        }
    }
}
