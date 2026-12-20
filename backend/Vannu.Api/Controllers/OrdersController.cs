using System.Net.Mail;
using System.Security.Claims;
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
[Route("api/orders")]
public class OrdersController : ControllerBase
{
    private static readonly string[] ValidMethods = ["UPI", "GPay", "PhonePe", "Card", "NetBanking"];

    private readonly AppDbContext _db;
    private readonly IConfiguration _cfg;
    private readonly RazorpayService _razorpay;
    private readonly OrderLifecycleService _lifecycle;
    private readonly ILogger<OrdersController> _log;

    public OrdersController(
        AppDbContext db,
        IConfiguration cfg,
        RazorpayService razorpay,
        OrderLifecycleService lifecycle,
        ILogger<OrdersController> log)
    {
        _db = db;
        _cfg = cfg;
        _razorpay = razorpay;
        _lifecycle = lifecycle;
        _log = log;
    }

    private int? CurrentUserId =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    // GET /api/orders — the signed-in customer's own history
    [HttpGet]
    [Authorize]
    public async Task<IActionResult> Mine()
    {
        var uid = CurrentUserId;
        var orders = await _db.Orders.AsNoTracking()
            .Where(o => o.UserId == uid)
            .Include(o => o.Items).ThenInclude(i => i.Product)
            .Include(o => o.Payment)
            .OrderByDescending(o => o.PlacedAt)
            .ToListAsync();

        return Ok(orders.Select(OrderMapper.ToDto));
    }

    // GET /api/orders/{ref} — owner or admin (guests get the summary from the place response)
    [HttpGet("{ref}")]
    [Authorize]
    public async Task<IActionResult> ByRef(string @ref)
    {
        var uid = CurrentUserId;                 // translate-friendly — no HttpContext calls inside SQL
        var isAdmin = User.IsInRole("Admin");

        var o = await _db.Orders.AsNoTracking()
            .Include(i => i.Items).ThenInclude(i => i.Product)
            .Include(i => i.Payment)
            .SingleOrDefaultAsync(x => x.Ref == @ref && (x.UserId == uid || isAdmin));

        return o is null ? NotFound(new { message = "Order not found." }) : Ok(OrderMapper.ToDto(o));
    }

    // POST /api/orders — registered members only; guests can browse but cannot buy.
    // Totals are computed SERVER-SIDE from catalog prices (never trust the client).
    [HttpPost]
    [Authorize]
    [EnableRateLimiting("orders")]
    public async Task<IActionResult> Place(PlaceOrderRequest req)
    {
        var uid = CurrentUserId;
        if (uid is null) return Unauthorized();

        if (req.Items is null || req.Items.Count == 0)
            return BadRequest(new { message = "No items in the order." });

        var method = ValidMethods.FirstOrDefault(m =>
            string.Equals(m, req.PaymentMethod, StringComparison.OrdinalIgnoreCase));
        if (method is null)
            return BadRequest(new { message = "Unsupported payment method." });

        // Contact snapshot is mandatory — order records stay reachable even if the profile changes later.
        var customerName = (req.Name ?? "").Trim();
        var customerEmail = (req.Email ?? "").Trim().ToLowerInvariant();
        var customerPhone = NormalizeIndianPhone(req.Phone);
        if (customerName.Length is < 2 or > 120 ||
            customerEmail.Length is 0 or > 254 ||
            !IsValidEmail(customerEmail) ||
            customerPhone is null)
            return BadRequest(new { message = "Enter a valid name, email and 10-digit mobile number on every order." });

        // Address snapshots are bounded and validated server-side; never persist
        // megabytes of arbitrary text or silently accept missing delivery fields.
        var deliveryLine1 = (req.DeliveryLine1 ?? "").Trim();
        var deliveryCity = (req.DeliveryCity ?? "").Trim();
        var deliveryState = (req.DeliveryState ?? "").Trim();
        var deliveryZip = (req.DeliveryZip ?? "").Trim();
        var billingLine1 = (req.BillingLine1 ?? "").Trim();
        var billingCity = (req.BillingCity ?? "").Trim();
        var billingState = (req.BillingState ?? "").Trim();
        var billingZip = (req.BillingZip ?? "").Trim();

        if (deliveryLine1.Length is < 5 or > 250 ||
            deliveryCity.Length is < 2 or > 100 ||
            deliveryState.Length is < 2 or > 100 ||
            !IsValidPin(deliveryZip) ||
            billingLine1.Length > 250 ||
            billingCity.Length > 100 ||
            billingState.Length > 100 ||
            (billingZip.Length > 0 && !IsValidPin(billingZip)))
            return BadRequest(new { message = "Enter a complete delivery address with a valid 6-digit PIN code." });

        var idempotencyKey = string.IsNullOrWhiteSpace(req.IdempotencyKey)
            ? null
            : req.IdempotencyKey.Trim();
        if (idempotencyKey is { Length: > 120 })
            return BadRequest(new { message = "Idempotency key is too long." });

        // A retried submission must return the original order, not create a second one.
        if (idempotencyKey is not null)
        {
            var existing = await _db.Orders.AsNoTracking()
                .Include(o => o.Payment)
                .SingleOrDefaultAsync(o => o.UserId == uid && o.IdempotencyKey == idempotencyKey);
            if (existing is not null) return Ok(ToPlacedResponse(existing));
        }

        var slugs = req.Items
            .Select(i => (i.Slug ?? "").Trim().ToLowerInvariant())
            .ToList();
        if (slugs.Any(string.IsNullOrWhiteSpace))
            return BadRequest(new { message = "One or more products are unavailable." });

        // Product lookup is case-insensitive, and every line must match. Reject
        // duplicate product lines and absurd order sizes.
        if (req.Items.Count > 50 || slugs.Count != slugs.Distinct().Count())
            return BadRequest(new { message = "One or more products are unavailable." });

        var products = await _db.Products
            .Where(p => slugs.Contains(p.Slug.ToLower()) && p.IsActive)
            .ToListAsync();
        if (products.Count != slugs.Count)
            return BadRequest(new { message = "One or more products are unavailable." });

        var bySlug = products.ToDictionary(p => p.Slug, StringComparer.OrdinalIgnoreCase);
        var subtotal = 0m;
        var items = new List<OrderItem>();
        foreach (var line in req.Items)
        {
            var key = (line.Slug ?? "").Trim().ToLowerInvariant();
            if (!bySlug.TryGetValue(key, out var p))
                return BadRequest(new { message = "One or more products are unavailable." });

            if (line.Qty is < 1 or > 20)
                return BadRequest(new { message = $"Quantity for {p.Name} must be between 1 and 20." });
            if (p.Stock < line.Qty)
                return BadRequest(new { message = $"Only {p.Stock} units of {p.Name} remain in stock." });

            subtotal += p.Price * line.Qty;
            items.Add(new OrderItem
            {
                ProductId = p.Id,
                ProductSlug = p.Slug,
                ProductName = p.Name,
                UnitPrice = p.Price,
                Qty = line.Qty
            });
        }

        var ship = subtotal > _cfg.GetValue<decimal>("Fees:FreeShippingOver")
            ? 0m
            : _cfg.GetValue<decimal>("Fees:Shipping");
        var total = decimal.Round(subtotal + ship, 2);

        // Allocate our public reference first so it can double as the Razorpay receipt.
        var orderRef = await NewRefAsync();

        // Create the Razorpay order FIRST — an unconfigured gateway must not leave a
        // paid-looking order row behind. The browser uses the gateway amount.
        // Razorpay receipts must be unique even if an earlier gateway attempt
        // failed after Razorpay created its order but before we persisted ours.
        var receipt = $"{orderRef}-{Guid.NewGuid():N}";
        var gatewayOrder = await _razorpay.CreateOrderAsync(total, receipt, orderRef);
        if (gatewayOrder is null)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new
            {
                message = "Online payments aren't available right now. Please try again later."
            });

        // Reserve stock with conditional UPDATEs inside one transaction. Two
        // concurrent checkouts can never both take the last unit.
        await using var tx = await _db.Database.BeginTransactionAsync();
        foreach (var line in items)
        {
            var updated = await _db.Products
                .Where(p => p.Id == line.ProductId && p.IsActive && p.Stock >= line.Qty)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.Stock, p => p.Stock - line.Qty));

            if (updated == 0)
            {
                await tx.RollbackAsync();
                var remaining = await _db.Products.AsNoTracking()
                    .Where(p => p.Id == line.ProductId)
                    .Select(p => p.Stock)
                    .SingleOrDefaultAsync();
                return BadRequest(new { message = $"Only {remaining} units of {line.ProductName} remain in stock." });
            }
        }

        var order = new Order
        {
            Ref = orderRef,
            IdempotencyKey = idempotencyKey,
            UserId = uid,
            CustomerName = customerName,
            CustomerEmail = customerEmail,
            CustomerPhone = customerPhone,
            Status = "Processing",
            Subtotal = subtotal,
            Shipping = ship,
            Total = total,
            DeliveryLine1 = deliveryLine1,
            DeliveryCity = deliveryCity,
            DeliveryState = deliveryState,
            DeliveryZip = deliveryZip,
            BillingLine1 = billingLine1.Length == 0 ? deliveryLine1 : billingLine1,
            BillingCity = billingCity.Length == 0 ? deliveryCity : billingCity,
            BillingState = billingState.Length == 0 ? deliveryState : billingState,
            BillingZip = billingZip.Length == 0 ? deliveryZip : billingZip,
            Items = items,
            Payment = new Payment
            {
                Method = method,
                Amount = total,
                Status = "Pending",
                ProviderOrderId = gatewayOrder.Id
            }
        };

        _db.Orders.Add(order);

        try
        {
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
        }
        catch (DbUpdateException) when (idempotencyKey is not null)
        {
            // A concurrent retry won the unique (UserId, IdempotencyKey) index.
            await tx.RollbackAsync();
            var existing = await _db.Orders.AsNoTracking()
                .Include(o => o.Payment)
                .SingleOrDefaultAsync(o => o.UserId == uid && o.IdempotencyKey == idempotencyKey);
            if (existing is not null) return Ok(ToPlacedResponse(existing));
            throw;
        }

        _log.LogInformation(
            "Order {OrderRef} created for user {UserId}: {ItemCount} line(s), ₹{Total}, gateway order {GatewayOrder}.",
            order.Ref, uid, items.Count, order.Total, gatewayOrder.Id);

        return Ok(ToPlacedResponse(order));
    }

    // POST /api/orders/{ref}/cancel — while still Processing (members only).
    // Restocks once and refunds a captured payment. The order/payment row locks
    // serialise this with capture, admin cancellation and the expiry sweep.
    [HttpPost("{ref}/cancel")]
    [Authorize]
    public async Task<IActionResult> Cancel(string @ref)
    {
        var uid = CurrentUserId;
        if (uid is null) return Unauthorized();

        var orderId = await _db.Orders.AsNoTracking()
            .Where(o => o.Ref == @ref && o.UserId == uid)
            .Select(o => (int?)o.Id)
            .SingleOrDefaultAsync();
        if (orderId is null) return NotFound(new { message = "Order not found." });

        string orderRef;
        string? paymentStatusForRefund;
        bool restocked;

        await using (var tx = await _db.Database.BeginTransactionAsync())
        {
            try
            {
                await OrderLock.LockAsync(_db, orderId.Value);
                _db.ChangeTracker.Clear();

                var order = await _db.Orders
                    .Include(o => o.Items)
                    .Include(o => o.Payment)
                    .SingleAsync(o => o.Id == orderId.Value);
                orderRef = order.Ref;

                if (order.Status is not "Processing")
                {
                    await tx.CommitAsync();
                    return BadRequest(new { message = $"Orders in status '{order.Status}' can't be cancelled." });
                }

                order.Status = "Cancelled";
                if (order.Payment is { Status: "Pending" } pending)
                    pending.Status = "Failed";

                paymentStatusForRefund = order.Payment?.Status;
                restocked = await _lifecycle.RestockInTransactionAsync(order);
                await _db.SaveChangesAsync();
                await tx.CommitAsync();
            }
            catch
            {
                await tx.RollbackAsync();
                throw;
            }
        }

        var refundPending = false;
        var refundError = (string?)null;
        if (paymentStatusForRefund is "Paid" or "PartiallyRefunded")
        {
            var refund = await _lifecycle.RefundAsync(
                orderId.Value,
                reason: $"Customer cancelled order {orderRef}");
            refundPending = refund.Pending;
            refundError = refund.Error;
        }

        var freshPaymentStatus = await _db.Orders.AsNoTracking()
            .Where(o => o.Id == orderId.Value)
            .Select(o => o.Payment != null ? o.Payment.Status : null)
            .SingleAsync();

        _log.LogInformation(
            "Order {OrderRef} cancelled by customer {UserId}; restocked={Restocked}, refundPending={RefundPending}.",
            orderRef, uid, restocked, refundPending);

        return Ok(new
        {
            message = refundPending
                ? $"Order {@ref} cancelled. Your refund is being processed."
                : $"Order {@ref} cancelled.",
            status = "Cancelled",
            paymentStatus = freshPaymentStatus,
            restocked,
            refundPending,
            refundError
        });
    }

    private OrderPlacedResponse ToPlacedResponse(Order order) => new(
        order.Ref,
        order.Total,
        order.Payment?.Method ?? "UPI",
        order.Payment?.ProviderOrderId,
        _razorpay.PublicKeyId,
        RazorpayService.ToPaise(order.Total),
        "INR",
        order.Status,
        order.Payment?.Status ?? "Pending",
        order.Payment?.ProviderPaymentId,
        order.Payment?.Status == "Paid");

    private async Task<string> NewRefAsync()
    {
        // "VN-XXXX" retry until unique (4 digits, demo-scale friendly)
        while (true)
        {
            var candidate = $"VN-{Random.Shared.Next(1000, 10000)}";
            if (!await _db.Orders.AnyAsync(o => o.Ref == candidate)) return candidate;
        }
    }

    private static bool IsValidEmail(string email)
    {
        try
        {
            var parsed = new MailAddress(email);
            return string.Equals(parsed.Address, email, StringComparison.OrdinalIgnoreCase);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static bool IsValidPin(string pin) =>
        System.Text.RegularExpressions.Regex.IsMatch(pin, "^[1-9][0-9]{5}$");

    /// <summary>Accepts +91/0-prefixed Indian mobile numbers and stores 10 digits.</summary>
    private static string? NormalizeIndianPhone(string? raw)
    {
        var digits = new string((raw ?? "").Where(char.IsDigit).ToArray());
        if (digits.Length == 12 && digits.StartsWith("91", StringComparison.Ordinal))
            digits = digits[2..];
        else if (digits.Length == 11 && digits.StartsWith('0'))
            digits = digits[1..];
        return digits.Length == 10 && digits[0] is >= '6' and <= '9'
            ? digits
            : null;
    }
}
