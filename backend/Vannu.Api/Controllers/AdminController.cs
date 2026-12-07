using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Dtos;
using Vannu.Api.Models;
using Vannu.Api.Services;

namespace Vannu.Api.Controllers;

[ApiController]
[Route("api/admin")]
[Authorize(Roles = "Admin")]
public class AdminController : ControllerBase
{
    private static readonly string[] ValidStatuses = ["Processing", "Shipped", "Delivered", "Cancelled"];

    // Fulfilment only moves forward. Cancelling is allowed before dispatch;
    // after dispatch the order must be delivered and refunded separately.
    private static readonly Dictionary<string, string[]> AllowedTransitions =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["Processing"] = ["Shipped", "Cancelled"],
            ["Shipped"] = ["Delivered"],
            ["Delivered"] = [],
            ["Cancelled"] = []
        };

    private static readonly string[] ImageExtensions = [".jpg", ".jpeg", ".png", ".webp"];
    private const int MaxImageBytes = 5 * 1024 * 1024;

    private readonly AppDbContext _db;
    private readonly IWebHostEnvironment _env;
    private readonly OrderLifecycleService _lifecycle;
    private readonly OrderEmailService _orderEmail;
    private readonly StoreProfileService _storeProfile;
    private readonly ILogger<AdminController> _log;

    public AdminController(
        AppDbContext db,
        IWebHostEnvironment env,
        OrderLifecycleService lifecycle,
        OrderEmailService orderEmail,
        StoreProfileService storeProfile,
        ILogger<AdminController> log)
    {
        _db = db;
        _env = env;
        _lifecycle = lifecycle;
        _orderEmail = orderEmail;
        _storeProfile = storeProfile;
        _log = log;
    }

    // GET /api/admin/stats — dashboard cards
    [HttpGet("stats")]
    public async Task<IActionResult> Stats()
    {
        var orders = await _db.Orders.AsNoTracking().Select(o => new { o.Status, o.Total }).ToListAsync();
        var byStatus = orders.GroupBy(o => o.Status)
            .ToDictionary(g => g.Key, g => g.Count());

        return Ok(new
        {
            totalOrders = orders.Count,
            revenue = orders.Where(o => o.Status != "Cancelled").Sum(o => o.Total),
            activeOrders = byStatus.Where(k => k.Key is "Processing" or "Shipped").Sum(k => k.Value),
            products = await _db.Products.CountAsync(p => p.IsActive),
            byStatus
        });
    }

    // GET /api/admin/store-profile — editable seller identity (GSTIN, FSSAI, address…)
    [HttpGet("store-profile")]
    public async Task<IActionResult> GetStoreProfile(CancellationToken ct)
    {
        var profile = await _storeProfile.GetAsync(ct);
        return Ok(ToStoreProfileDto(profile));
    }

    // PUT /api/admin/store-profile — persists the public identity used by the
    // footer, invoices and order emails. Blank optional values are allowed.
    [HttpPut("store-profile")]
    public async Task<IActionResult> UpdateStoreProfile(
        SaveStoreProfileRequest req,
        CancellationToken ct)
    {
        if (!StoreProfileValidation.TryNormalize(req, out var clean, out var errors))
            return BadRequest(new
            {
                message = string.Join(" ", errors),
                errors
            });

        var saved = await _storeProfile.SaveAsync(clean, User.Identity?.Name, ct);
        _log.LogInformation("Admin {Admin} updated the store profile.",
            User.Identity?.Name ?? "unknown");

        return Ok(ToStoreProfileDto(saved));
    }

    // GET /api/admin/reports/sales?period=weekly|monthly|yearly
    // Aggregates non-cancelled orders into the last 12 weeks/months or 5 years.
    [HttpGet("reports/sales")]
    public async Task<IActionResult> SalesReport([FromQuery] string? period = "monthly")
    {
        var normalized = (period ?? "").Trim().ToLowerInvariant();
        if (normalized is not ("weekly" or "monthly" or "yearly"))
            return BadRequest(new { message = "period must be one of: weekly, monthly, yearly." });

        /* Orders are stored in UTC; Vannu's business day is India Standard Time.
           IST has no DST, so a fixed +05:30 offset keeps period boundaries stable. */
        const double istOffsetHours = 5.5;
        var nowLocal = DateTime.UtcNow.AddHours(istOffsetHours);
        var buckets = new List<SalesBucket>();
        DateTime firstStart;

        if (normalized == "weekly")
        {
            var daysSinceMonday = ((int)nowLocal.DayOfWeek + 6) % 7;
            var currentWeekStart = nowLocal.Date.AddDays(-daysSinceMonday);
            firstStart = currentWeekStart.AddDays(-7 * 11);

            for (var i = 0; i < 12; i++)
            {
                var start = firstStart.AddDays(7 * i);
                buckets.Add(new SalesBucket { Start = start, End = start.AddDays(6) });
            }
        }
        else if (normalized == "monthly")
        {
            var currentMonthStart = new DateTime(nowLocal.Year, nowLocal.Month, 1);
            firstStart = currentMonthStart.AddMonths(-11);

            for (var i = 0; i < 12; i++)
            {
                var start = firstStart.AddMonths(i);
                buckets.Add(new SalesBucket { Start = start, End = start.AddMonths(1).AddDays(-1) });
            }
        }
        else
        {
            var currentYearStart = new DateTime(nowLocal.Year, 1, 1);
            firstStart = currentYearStart.AddYears(-4);

            for (var i = 0; i < 5; i++)
            {
                var start = firstStart.AddYears(i);
                buckets.Add(new SalesBucket { Start = start, End = start.AddYears(1).AddDays(-1) });
            }
        }

        var startUtc = firstStart.AddHours(-istOffsetHours);
        var endUtc = buckets[^1].End.AddDays(1).AddHours(-istOffsetHours);

        var orders = await _db.Orders.AsNoTracking()
            .Where(o => o.PlacedAt >= startUtc && o.PlacedAt < endUtc)
            .Select(o => new
            {
                o.PlacedAt,
                o.Status,
                o.Total,
                Units = o.Items.Sum(i => i.Qty),
                Refunded = o.Payment == null ? 0m : (o.Payment.RefundedAmount ?? 0m)
            })
            .ToListAsync();

        foreach (var order in orders)
        {
            var local = DateTime.SpecifyKind(order.PlacedAt, DateTimeKind.Utc).AddHours(istOffsetHours);
            var index = normalized switch
            {
                "weekly" => (local.Date - firstStart.Date).Days / 7,
                "monthly" => (local.Year - firstStart.Year) * 12 + local.Month - firstStart.Month,
                _ => local.Year - firstStart.Year
            };

            if (index < 0 || index >= buckets.Count) continue;

            var bucket = buckets[index];
            if (string.Equals(order.Status, "Cancelled", StringComparison.OrdinalIgnoreCase))
            {
                bucket.CancelledOrders++;
                continue;
            }

            bucket.Orders++;
            bucket.Units += order.Units;
            bucket.GrossSales += order.Total;
            bucket.Refunds += order.Refunded;
        }

        var rows = buckets.Select(b => new
        {
            key = normalized switch
            {
                "weekly" => b.Start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                "monthly" => b.Start.ToString("yyyy-MM", CultureInfo.InvariantCulture),
                _ => b.Start.ToString("yyyy", CultureInfo.InvariantCulture)
            },
            label = normalized switch
            {
                "weekly" => WeeklyLabel(b.Start, b.End),
                "monthly" => b.Start.ToString("MMMM yyyy", CultureInfo.InvariantCulture),
                _ => b.Start.ToString("yyyy", CultureInfo.InvariantCulture)
            },
            periodStart = b.Start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            periodEnd = b.End.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            orders = b.Orders,
            units = b.Units,
            grossSales = b.GrossSales,
            refunds = b.Refunds,
            netSales = b.GrossSales - b.Refunds,
            cancelledOrders = b.CancelledOrders
        }).ToList();

        var gross = buckets.Sum(b => b.GrossSales);
        var refunds = buckets.Sum(b => b.Refunds);

        return Ok(new
        {
            period = normalized,
            title = normalized switch
            {
                "weekly" => "Weekly sales",
                "monthly" => "Monthly sales",
                _ => "Yearly sales"
            },
            windowLabel = normalized switch
            {
                "weekly" => "Last 12 weeks",
                "monthly" => "Last 12 months",
                _ => "Last 5 years"
            },
            @from = buckets[0].Start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            @to = buckets[^1].End.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            generatedAt = DateTime.UtcNow,
            totals = new
            {
                orders = buckets.Sum(b => b.Orders),
                units = buckets.Sum(b => b.Units),
                grossSales = gross,
                refunds,
                netSales = gross - refunds,
                cancelledOrders = buckets.Sum(b => b.CancelledOrders)
            },
            rows
        });
    }

    // GET /api/admin/orders — every order, newest first
    [HttpGet("orders")]
    public async Task<IActionResult> Orders()
    {
        var orders = await _db.Orders.AsNoTracking()
            .Include(o => o.Items).ThenInclude(i => i.Product)
            .Include(o => o.Payment)
            .Include(o => o.User)
            .OrderByDescending(o => o.PlacedAt)
            .ToListAsync();

        return Ok(orders.Select(OrderMapper.ToDto));
    }

    // PATCH /api/admin/orders/{ref}/status  body: { "status": "Shipped" }
    [HttpPatch("orders/{ref}/status")]
    public async Task<IActionResult> UpdateStatus(string @ref, UpdateStatusRequest req)
    {
        if (!ValidStatuses.Contains(req.Status, StringComparer.OrdinalIgnoreCase))
            return BadRequest(new { message = $"status must be one of: {string.Join(", ", ValidStatuses)}" });

        var target = ValidStatuses.First(s =>
            string.Equals(s, req.Status, StringComparison.OrdinalIgnoreCase));

        var order = await _db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .SingleOrDefaultAsync(o => o.Ref == @ref);

        if (order is null) return NotFound(new { message = "Order not found." });
        if (string.Equals(order.Status, target, StringComparison.OrdinalIgnoreCase))
            return Ok(new { @ref = order.Ref, status = order.Status });

        if (!AllowedTransitions.TryGetValue(order.Status, out var allowed) ||
            !allowed.Contains(target, StringComparer.OrdinalIgnoreCase))
        {
            return BadRequest(new
            {
                message = AllowedTransitions.TryGetValue(order.Status, out var next) && next.Length > 0
                    ? $"Order {order.Ref} is {order.Status}; the next allowed status is {string.Join(" or ", next)}."
                    : $"Order {order.Ref} is {order.Status} and can't be changed."
            });
        }

        var previous = order.Status;
        order.Status = target;

        if (target == "Cancelled")
        {
            await _lifecycle.RestockAsync(order);

            if (order.Payment is { Status: "Pending" } pending)
                pending.Status = "Failed";
        }

        await _db.SaveChangesAsync();
        _log.LogInformation("Admin changed order {OrderRef} from {Previous} to {Target}.",
            order.Ref, previous, target);

        var refundPending = false;
        string? refundError = null;

        if (target == "Cancelled" && order.Payment is { Status: "Paid" })
        {
            var refund = await _lifecycle.RefundAsync(
                order,
                reason: $"Admin cancelled order {order.Ref}");
            refundPending = refund.Pending;
            refundError = refund.Error;
        }

        return Ok(new
        {
            @ref = order.Ref,
            status = order.Status,
            paymentStatus = order.Payment?.Status,
            restocked = order.StockRestored,
            refundPending,
            refundError
        });
    }

    // POST /api/admin/orders/{ref}/refund  body: { "amount": 123.45 } (omit for full)
    [HttpPost("orders/{ref}/refund")]
    public async Task<IActionResult> Refund(string @ref, AdminRefundRequest req)
    {
        var order = await _db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .SingleOrDefaultAsync(o => o.Ref == @ref);

        if (order is null) return NotFound(new { message = "Order not found." });
        if (order.Payment is null)
            return BadRequest(new { message = "This order has no online payment to refund." });

        var refund = await _lifecycle.RefundAsync(
            order,
            req.Amount,
            $"Admin refund for order {order.Ref}");

        if (!refund.Accepted && !refund.Pending)
            return BadRequest(new { message = refund.Error });

        return Ok(new
        {
            @ref = order.Ref,
            paymentStatus = order.Payment.Status,
            refundedAmount = order.Payment.RefundedAmount,
            providerRefundId = order.Payment.ProviderRefundId,
            pending = refund.Pending,
            message = refund.Pending
                ? "The refund is pending. Razorpay will confirm it by webhook."
                : "Refund accepted by Razorpay."
        });
    }

    // POST /api/admin/orders/{ref}/resend-confirmation
    [HttpPost("orders/{ref}/resend-confirmation")]
    public async Task<IActionResult> ResendConfirmation(string @ref)
    {
        var order = await _db.Orders
            .Include(o => o.Payment)
            .SingleOrDefaultAsync(o => o.Ref == @ref);

        if (order is null) return NotFound(new { message = "Order not found." });
        if (order.Payment?.Status is not ("Paid" or "PartiallyRefunded"))
            return BadRequest(new { message = "Confirmation emails are only sent for paid orders." });
        if (string.IsNullOrWhiteSpace(order.CustomerEmail))
            return BadRequest(new { message = "This order has no customer email address." });

        // Clear the idempotency marker so the email service sends again.
        order.ConfirmationEmailSentAt = null;
        await _db.SaveChangesAsync();

        var sent = await _orderEmail.SendConfirmationAsync(order.Ref);
        if (!sent)
            return StatusCode(StatusCodes.Status502BadGateway,
                new { message = "The confirmation email could not be sent. Check the SMTP settings and try again." });

        return Ok(new { @ref = order.Ref, message = "Confirmation email sent." });
    }

    // GET /api/admin/products — all products incl. inactive
    [HttpGet("products")]
    public async Task<IActionResult> Products() =>
        Ok(await _db.Products.AsNoTracking().OrderBy(p => p.Id).ToListAsync());

    // POST /api/admin/products
    [HttpPost("products")]
    public async Task<IActionResult> Create(SaveProductRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Slug) || string.IsNullOrWhiteSpace(req.Name))
            return BadRequest(new { message = "Slug and name are required." });

        if (await _db.Products.AnyAsync(p => p.Slug == req.Slug))
            return Conflict(new { message = "A product with this slug already exists." });

        var p = new Product();
        Map(req, p);
        _db.Products.Add(p);
        await _db.SaveChangesAsync();
        return Ok(p);
    }

    // PUT /api/admin/products/{slug}
    [HttpPut("products/{slug}")]
    public async Task<IActionResult> Update(string slug, SaveProductRequest req)
    {
        var p = await _db.Products.SingleOrDefaultAsync(x => x.Slug == slug);
        if (p is null) return NotFound(new { message = "Product not found." });

        Map(req, p);
        await _db.SaveChangesAsync();
        return Ok(p);
    }

    // DELETE /api/admin/products/{slug} — soft delete (keeps order history intact)
    [HttpDelete("products/{slug}")]
    public async Task<IActionResult> Deactivate(string slug)
    {
        var p = await _db.Products.SingleOrDefaultAsync(x => x.Slug == slug);
        if (p is null) return NotFound(new { message = "Product not found." });

        p.IsActive = false;
        await _db.SaveChangesAsync();
        return Ok(new { slug = p.Slug, isActive = p.IsActive });
    }

    // POST /api/admin/products/image — "pick a file from the local machine" support.
    // Saves under wwwroot/uploads and returns the public URL ("/uploads/xxx.jpg").
    [HttpPost("products/image")]
    public async Task<IActionResult> UploadImage(IFormFile image)
    {
        if (image is null || image.Length == 0)
            return BadRequest(new { message = "No file uploaded." });

        var ext = Path.GetExtension(image.FileName).ToLowerInvariant();
        if (!ImageExtensions.Contains(ext))
            return BadRequest(new { message = "Only .jpg, .jpeg, .png or .webp images are allowed." });
        if (image.Length > MaxImageBytes)
            return BadRequest(new { message = "Image must be smaller than 5 MB." });

        var dir = Path.Combine(_env.WebRootPath ?? Path.Combine(_env.ContentRootPath, "wwwroot"), "uploads");
        Directory.CreateDirectory(dir);

        var name = $"{Guid.NewGuid():N}{ext}";
        await using var stream = System.IO.File.Create(Path.Combine(dir, name));
        await image.CopyToAsync(stream);

        return Ok(new { url = $"/uploads/{name}" });
    }

    private sealed class SalesBucket
    {
        public DateTime Start { get; init; }
        public DateTime End { get; init; }
        public int Orders { get; set; }
        public int Units { get; set; }
        public decimal GrossSales { get; set; }
        public decimal Refunds { get; set; }
        public int CancelledOrders { get; set; }
    }

    private static string WeeklyLabel(DateTime start, DateTime end) =>
        start.Year == end.Year
            ? $"{start.ToString("d MMM", CultureInfo.InvariantCulture)} – {end.ToString("d MMM yyyy", CultureInfo.InvariantCulture)}"
            : $"{start.ToString("d MMM yyyy", CultureInfo.InvariantCulture)} – {end.ToString("d MMM yyyy", CultureInfo.InvariantCulture)}";

    private static StoreProfileDto ToStoreProfileDto(StoreProfile p) => new(
        p.Name, p.LegalName, p.Address, p.Gstin, p.Fssai,
        p.Email, p.Phone, p.State, p.GstRate, p.HsnCode,
        p.StoreUrl, p.SupportEmail,
        p.InstagramUrl, p.FacebookUrl, p.YoutubeUrl,
        p.UpdatedAt, p.UpdatedBy);

    private static void Map(SaveProductRequest req, Product p)
    {
        p.Slug = req.Slug;
        p.Name = req.Name;
        p.Meta = req.Meta;
        p.Tag = req.Tag;
        p.Category = req.Category;
        p.Price = req.Price;
        p.Mrp = req.Mrp;
        p.Image = req.Image;
        p.ShortDesc = req.ShortDesc;
        p.Description = req.Description;
        p.Ingredients = req.Ingredients;
        p.Stock = req.Stock;
        p.IsActive = req.IsActive;
    }
}
