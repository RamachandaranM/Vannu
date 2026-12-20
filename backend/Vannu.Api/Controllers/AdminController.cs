using System.Globalization;
using System.Security.Claims;
using System.Text.RegularExpressions;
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
    private static readonly string[] ValidCategories = ["Fruit", "Vegetable", "Blends"];
    private static readonly string[] ValidTags = ["", "Bestseller", "New", "Value", "Limited"];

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
    private const decimal MaxCatalogPrice = 10_000_000m;
    private static readonly Regex SlugPattern =
        new("^[a-z0-9]+(?:-[a-z0-9]+)*$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private string Actor =>
        User.FindFirstValue(ClaimTypes.Email) ?? User.Identity?.Name ?? "unknown";

    private static bool IsCapturedPayment(string? status) =>
        status is "Paid" or "RefundPending" or "PartiallyRefunded" or "Refunded";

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

    // GET /api/admin/stats — dashboard cards (captured payments only, net of refunds)
    [HttpGet("stats")]
    public async Task<IActionResult> Stats()
    {
        var rows = await _db.Orders.AsNoTracking()
            .Select(o => new
            {
                o.Status,
                o.Total,
                PaymentStatus = o.Payment != null ? o.Payment.Status : null,
                Refunded = o.Payment != null ? (o.Payment.RefundedAmount ?? 0m) : 0m
            })
            .ToListAsync();

        // Unpaid and failed checkouts are not sales; cancelled orders are excluded
        // from active/revenue totals. Refunds are subtracted so revenue isn't
        // overstated after a refund.
        var paid = rows
            .Where(o => IsCapturedPayment(o.PaymentStatus) && o.Status != "Cancelled")
            .ToList();
        var byStatus = paid.GroupBy(o => o.Status)
            .ToDictionary(g => g.Key, g => g.Count());

        return Ok(new
        {
            totalOrders = paid.Count,
            revenue = paid.Sum(o => o.Total - o.Refunded),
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

        var saved = await _storeProfile.SaveAsync(clean, Actor, ct);
        _log.LogInformation("Admin {Admin} updated the store profile.", Actor);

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
                PaymentStatus = o.Payment != null ? o.Payment.Status : null,
                Units = o.Items.Sum(i => i.Qty),
                Refunded = o.Payment == null ? 0m : (o.Payment.RefundedAmount ?? 0m)
            })
            .ToListAsync();

        foreach (var order in orders)
        {
            // Sales reports only include orders whose payment was actually captured
            // (including later refunded/refund-pending captures). Pending/failed
            // checkouts must never appear as revenue.
            if (!IsCapturedPayment(order.PaymentStatus)) continue;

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
        var requested = (req.Status ?? "").Trim();
        if (!ValidStatuses.Contains(requested, StringComparer.OrdinalIgnoreCase))
            return BadRequest(new { message = $"status must be one of: {string.Join(", ", ValidStatuses)}" });

        var target = ValidStatuses.First(s =>
            string.Equals(s, requested, StringComparison.OrdinalIgnoreCase));

        var found = await _db.Orders.AsNoTracking()
            .Where(o => o.Ref == @ref)
            .Select(o => new { o.Id })
            .SingleOrDefaultAsync();
        if (found is null) return NotFound(new { message = "Order not found." });

        var orderId = found.Id;
        var orderRef = @ref;
        var previous = "";
        var restocked = false;
        string? paymentBeforeRefund = null;
        var refundNeeded = false;
        var refundPending = false;
        string? refundError = null;

        await using (var tx = await _db.Database.BeginTransactionAsync())
        {
            try
            {
                await OrderLock.LockAsync(_db, orderId);
                _db.ChangeTracker.Clear();

                var order = await _db.Orders
                    .Include(o => o.Items)
                    .Include(o => o.Payment)
                    .SingleAsync(o => o.Id == orderId);
                orderRef = order.Ref;

                if (string.Equals(order.Status, target, StringComparison.OrdinalIgnoreCase))
                {
                    await tx.CommitAsync();
                    var same = await LoadFreshOrderStateAsync(orderId);
                    return Ok(new
                    {
                        @ref = orderRef,
                        status = same.Status,
                        paymentStatus = same.PaymentStatus,
                        restocked = same.StockRestored,
                        refundPending = false,
                        refundError = (string?)null
                    });
                }

                if (!AllowedTransitions.TryGetValue(order.Status, out var allowed) ||
                    !allowed.Contains(target, StringComparer.OrdinalIgnoreCase))
                {
                    await tx.CommitAsync();
                    return BadRequest(new
                    {
                        message = AllowedTransitions.TryGetValue(order.Status, out var next) && next.Length > 0
                            ? $"Order {order.Ref} is {order.Status}; the next allowed status is {string.Join(" or ", next)}."
                            : $"Order {order.Ref} is {order.Status} and can't be changed."
                    });
                }

                // Fulfilment must never move forward on an unpaid/failed/refunded
                // payment. Captured Paid or PartiallyRefunded orders are allowed.
                if (target is "Shipped" or "Delivered" &&
                    order.Payment?.Status is not ("Paid" or "PartiallyRefunded"))
                {
                    await tx.CommitAsync();
                    return BadRequest(new
                    {
                        message = "This order can only be marked Shipped or Delivered after its online payment has been captured."
                    });
                }

                previous = order.Status;
                order.Status = target;

                if (target == "Cancelled")
                {
                    if (order.Payment is { Status: "Pending" } pending)
                        pending.Status = "Failed";

                    restocked = await _lifecycle.RestockInTransactionAsync(order);
                    restocked = order.StockRestored;
                    paymentBeforeRefund = order.Payment?.Status;
                    refundNeeded = paymentBeforeRefund is "Paid" or "PartiallyRefunded";
                }

                await _db.SaveChangesAsync();
                await tx.CommitAsync();
            }
            catch
            {
                await tx.RollbackAsync();
                throw;
            }
        }

        _log.LogInformation("Admin {Admin} changed order {OrderRef} from {Previous} to {Target}.",
            Actor, orderRef, previous, target);

        if (refundNeeded)
        {
            var refund = await _lifecycle.RefundAsync(
                orderId,
                reason: $"Admin cancelled order {orderRef}");
            refundPending = refund.Pending;
            refundError = refund.Error;
            if (!refund.Accepted && !refund.Pending)
                _log.LogError("Automatic refund for admin-cancelled order {OrderRef} failed: {Error}",
                    orderRef, refund.Error);
        }
        else if (target == "Cancelled" && paymentBeforeRefund == "RefundPending")
        {
            refundPending = true;
        }

        var fresh = await LoadFreshOrderStateAsync(orderId);
        return Ok(new
        {
            @ref = orderRef,
            status = fresh.Status,
            paymentStatus = fresh.PaymentStatus,
            restocked = fresh.StockRestored,
            refundPending,
            refundError
        });
    }

    // POST /api/admin/orders/{ref}/refund  body: { "amount": 123.45 } (omit for full)
    // Retrying a RefundPending payment reconciles it first; if Razorpay confirms
    // the prior attempt failed, the retry is issued. Abandoned attempts are also
    // retried by the background PendingRefundReconciler.
    [HttpPost("orders/{ref}/refund")]
    public async Task<IActionResult> Refund(string @ref, AdminRefundRequest req)
    {
        var found = await _db.Orders.AsNoTracking()
            .Where(o => o.Ref == @ref)
            .Select(o => new
            {
                o.Id,
                o.Ref,
                HasPayment = o.Payment != null
            })
            .SingleOrDefaultAsync();

        if (found is null) return NotFound(new { message = "Order not found." });
        if (!found.HasPayment)
            return BadRequest(new { message = "This order has no online payment to refund." });

        var refund = await _lifecycle.RefundAsync(
            found.Id,
            req.Amount,
            $"Admin refund for order {found.Ref}");

        if (!refund.Accepted && !refund.Pending)
            return BadRequest(new { message = refund.Error });

        var state = await _db.Payments.AsNoTracking()
            .Where(p => p.OrderId == found.Id)
            .Select(p => new { p.Status, p.RefundedAmount, p.ProviderRefundId })
            .SingleAsync();

        var message = refund.Pending
            ? "The refund is pending at Razorpay and will be reconciled automatically."
            : state.Status == "Refunded"
                ? "Refund completed."
                : state.Status == "PartiallyRefunded"
                    ? "Refund processed. The remaining amount can be refunded separately."
                    : "Refund accepted by Razorpay.";

        _log.LogInformation(
            "Admin {Admin} requested refund for order {OrderRef} (amount {Amount}, pending {Pending}); payment now {Status}, refunded ₹{Refunded:N2}.",
            Actor, found.Ref, req.Amount, refund.Pending, state.Status, state.RefundedAmount ?? 0m);

        return Ok(new
        {
            @ref = found.Ref,
            paymentStatus = state.Status,
            refundedAmount = state.RefundedAmount,
            providerRefundId = state.ProviderRefundId,
            pending = refund.Pending,
            message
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

        _log.LogInformation("Admin {Admin} requested confirmation resend for order {OrderRef}.",
            Actor, order.Ref);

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
        var error = ValidateProduct(req);
        if (error is not null) return BadRequest(new { message = error });

        var slug = req.Slug.Trim();
        if (await _db.Products.AnyAsync(p => p.Slug == slug))
            return Conflict(new { message = "A product with this slug already exists." });

        var p = new Product();
        Map(req, p);
        p.Slug = slug;
        _db.Products.Add(p);
        await _db.SaveChangesAsync();

        _log.LogInformation("Admin {Admin} created product {Slug} ({Name}).", Actor, p.Slug, p.Name);
        return Ok(p);
    }

    // PUT /api/admin/products/{slug}
    [HttpPut("products/{slug}")]
    public async Task<IActionResult> Update(string slug, SaveProductRequest req)
    {
        var error = ValidateProduct(req);
        if (error is not null) return BadRequest(new { message = error });

        if (!string.Equals((req.Slug ?? "").Trim(), slug, StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { message = "Product slug can't be changed after creation." });

        var p = await _db.Products.SingleOrDefaultAsync(x => x.Slug == slug);
        if (p is null) return NotFound(new { message = "Product not found." });

        Map(req, p);
        p.Slug = slug; // URL identity is immutable; Map must not move the row
        await _db.SaveChangesAsync();

        _log.LogInformation("Admin {Admin} updated product {Slug}.", Actor, p.Slug);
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
        _log.LogInformation("Admin {Admin} deactivated product {Slug}.", Actor, p.Slug);
        return Ok(new { slug = p.Slug, isActive = p.IsActive });
    }

    // POST /api/admin/products/image — "pick a file from the local machine" support.
    // Saves under wwwroot/uploads and returns the public URL ("/uploads/xxx.jpg").
    [HttpPost("products/image")]
    [RequestSizeLimit(MaxImageBytes + 1_048_576)]
    public async Task<IActionResult> UploadImage(IFormFile image)
    {
        if (image is null || image.Length == 0)
            return BadRequest(new { message = "No file uploaded." });

        var ext = Path.GetExtension(image.FileName).ToLowerInvariant();
        if (!ImageExtensions.Contains(ext))
            return BadRequest(new { message = "Only .jpg, .jpeg, .png or .webp images are allowed." });
        if (image.Length > MaxImageBytes)
            return BadRequest(new { message = "Image must be smaller than 5 MB." });
        if (!await HasValidImageSignatureAsync(image, ext))
            return BadRequest(new { message = "The uploaded file is not a valid JPG, PNG or WebP image." });

        var dir = Path.Combine(_env.WebRootPath ?? Path.Combine(_env.ContentRootPath, "wwwroot"), "uploads");
        Directory.CreateDirectory(dir);

        var name = $"{Guid.NewGuid():N}{ext}";
        await using var stream = System.IO.File.Create(Path.Combine(dir, name));
        await image.CopyToAsync(stream);

        _log.LogInformation("Admin {Admin} uploaded product image {File}.", Actor, name);
        return Ok(new { url = $"/uploads/{name}" });
    }

    private async Task<FreshOrderState> LoadFreshOrderStateAsync(int orderId) =>
        await _db.Orders.AsNoTracking()
            .Where(o => o.Id == orderId)
            .Select(o => new FreshOrderState(
                o.Status,
                o.Payment != null ? o.Payment.Status : null,
                o.StockRestored))
            .SingleAsync();

    private sealed record FreshOrderState(string Status, string? PaymentStatus, bool StockRestored);

    private static string? ValidateProduct(SaveProductRequest req)
    {
        var slug = (req.Slug ?? "").Trim();
        var name = (req.Name ?? "").Trim();
        var category = (req.Category ?? "").Trim();
        var tag = (req.Tag ?? "").Trim();
        var meta = (req.Meta ?? "").Trim();
        var image = (req.Image ?? "").Trim();
        var shortDesc = (req.ShortDesc ?? "").Trim();
        var description = (req.Description ?? "").Trim();
        var ingredients = req.Ingredients ?? "";

        if (slug.Length is 0 or > 80 || !SlugPattern.IsMatch(slug))
            return "Slug must be lowercase letters, numbers and single hyphens (max 80 characters).";
        if (name.Length is 0 or > 120)
            return "Product name must be 1–120 characters.";
        if (category.Length is 0 || !ValidCategories.Contains(category, StringComparer.OrdinalIgnoreCase))
            return $"Category must be one of: {string.Join(", ", ValidCategories)}.";
        if (!ValidTags.Contains(tag, StringComparer.OrdinalIgnoreCase))
            return $"Tag must be one of: {string.Join(", ", ValidTags.Where(t => t.Length > 0))} or empty.";
        if (decimal.Round(req.Price, 2) < 1m || req.Price > MaxCatalogPrice)
            return "Price must be between ₹1.00 and ₹1,00,00,000.";
        if (req.Mrp is < 0m or > MaxCatalogPrice)
            return "MRP must be between ₹0 and ₹1,00,00,000.";
        if (req.Stock is < 0 or > 1_000_000)
            return "Stock must be between 0 and 1,000,000.";
        if (meta.Length > 300)
            return "Meta line must be 300 characters or fewer.";
        if (image.Length is 0 or > 500)
            return "Product image reference is required and must be 500 characters or fewer.";
        if (shortDesc.Length > 2000)
            return "Short description must be 2000 characters or fewer.";
        if (description.Length > 30000)
            return "Description must be 30,000 characters or fewer.";
        if (ingredients.Length > 8000)
            return "Ingredients must be 8000 characters or fewer.";

        return null;
    }

    private static async Task<bool> HasValidImageSignatureAsync(IFormFile image, string ext)
    {
        var header = new byte[12];
        await using var probe = image.OpenReadStream();
        var read = await probe.ReadAsync(header.AsMemory(0, header.Length));
        if (read < 3) return false;

        return ext switch
        {
            ".jpg" or ".jpeg" =>
                read >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF,
            ".png" =>
                read >= 8 &&
                header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47 &&
                header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A,
            ".webp" =>
                read >= 12 &&
                header[0] == (byte)'R' && header[1] == (byte)'I' &&
                header[2] == (byte)'F' && header[3] == (byte)'F' &&
                header[8] == (byte)'W' && header[9] == (byte)'E' &&
                header[10] == (byte)'B' && header[11] == (byte)'P',
            _ => false
        };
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
        p.Slug = (req.Slug ?? "").Trim();
        p.Name = (req.Name ?? "").Trim();
        p.Meta = (req.Meta ?? "").Trim();
        p.Tag = string.IsNullOrWhiteSpace(req.Tag) ? null : req.Tag.Trim();
        p.Category = ValidCategories.First(c =>
            string.Equals(c, (req.Category ?? "").Trim(), StringComparison.OrdinalIgnoreCase));
        p.Price = decimal.Round(req.Price, 2);
        p.Mrp = req.Mrp is null ? null : decimal.Round(req.Mrp.Value, 2);
        p.Image = (req.Image ?? "").Trim();
        p.ShortDesc = (req.ShortDesc ?? "").Trim();
        p.Description = (req.Description ?? "").Trim();
        p.Ingredients = req.Ingredients;
        p.Stock = req.Stock;
        p.IsActive = req.IsActive;
    }
}
