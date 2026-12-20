using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Dtos;
using Vannu.Api.Models;

namespace Vannu.Api.Controllers;

[ApiController]
[Route("api/products")]
public class ProductsController : ControllerBase
{
    private static readonly string[] ValidFilters = ["All", "Fruit", "Vegetable", "Blends"];
    private static readonly string[] VideoExtensions = [".mp4", ".webm", ".mov"];
    private const int MaxVideoBytes = 50 * 1024 * 1024;

    private readonly AppDbContext _db;
    private readonly IWebHostEnvironment _env;

    public ProductsController(AppDbContext db, IWebHostEnvironment env)
    {
        _db = db;
        _env = env;
    }

    private int? CurrentUserId =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    /* Bought = a non-cancelled order whose online payment was actually captured.
       A merely placed (unpaid) order must not unlock reviews or uploads. */
    private Task<bool> HasPurchasedAsync(int userId, int productId) =>
        _db.OrderItems.AnyAsync(i =>
            i.ProductId == productId &&
            i.Order != null &&
            i.Order.UserId == userId &&
            i.Order.Status != "Cancelled" &&
            i.Order.Payment != null &&
            (i.Order.Payment.Status == "Paid" ||
             i.Order.Payment.Status == "PartiallyRefunded"));

    // GET /api/products?filter=All|Fruit|Vegetable|Blends
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? filter = "All")
    {
        if (filter is not null && !ValidFilters.Contains(filter, StringComparer.OrdinalIgnoreCase))
            return BadRequest(new { message = $"filter must be one of: {string.Join(", ", ValidFilters)}" });

        var query = _db.Products.AsNoTracking().Where(p => p.IsActive);

        if (!string.IsNullOrWhiteSpace(filter) &&
            !string.Equals(filter, "All", StringComparison.OrdinalIgnoreCase))
            query = query.Where(p => p.Category.ToLower() == filter.ToLower());

        var rows = await query
            .OrderByDescending(p => p.Tag == "Bestseller")
            .ThenBy(p => p.Id)
            .Select(p => new
            {
                p.Slug, p.Name, p.Meta, p.Tag, p.Category, p.Price, p.Mrp, p.Image,
                p.Stock,
                rating = p.Reviews.Any() ? (double?)Math.Round(p.Reviews.Average(r => (double)r.Stars), 1) : null,
                reviewCount = p.Reviews.Count
            })
            .ToListAsync();

        return Ok(rows);
    }

    // GET /api/products/{slug}
    [HttpGet("{slug}")]
    public async Task<IActionResult> Detail(string slug)
    {
        var p = await _db.Products.AsNoTracking()
            .Include(i => i.Reviews).ThenInclude(r => r.User)
            .SingleOrDefaultAsync(x => x.Slug == slug && x.IsActive);

        if (p is null) return NotFound(new { message = "Product not found." });

        return Ok(new
        {
            p.Slug, p.Name, p.Meta, p.Tag, p.Category, p.Price, p.Mrp, p.Image,
            p.Stock,
            p.ShortDesc, p.Description,
            ingredients = (p.Ingredients ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries),
            nutrition = (p.Nutrition ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries)
                .Select(line =>
                {
                    var i = line.IndexOf('|');
                    return i > 0
                        ? new { label = line[..i].Trim(), value = line[(i + 1)..].Trim() }
                        : new { label = line.Trim(), value = "" };
                }),
            rating = p.Reviews.Any() ? (double?)Math.Round(p.Reviews.Average(r => (double)r.Stars), 1) : null,
            reviewCount = p.Reviews.Count,
            reviews = p.Reviews
                .OrderByDescending(r => r.CreatedAt)
                .Select(r => new
                {
                    r.Id, r.Stars, r.Text, r.VideoUrl, r.CreatedAt,
                    userName = r.User == null ? "" : r.User.Name
                })
        });
    }

    // GET /api/products/{slug}/reviews
    [HttpGet("{slug}/reviews")]
    public async Task<IActionResult> Reviews(string slug) =>
        Ok(await _db.Reviews.AsNoTracking()
            .Where(r => r.Product!.Slug == slug)
            .OrderByDescending(r => r.CreatedAt)
            .Select(r => new
            {
                r.Id, r.Stars, r.Text, r.VideoUrl, r.CreatedAt,
                userName = r.User == null ? "" : r.User.Name
            })
            .ToListAsync());

    // GET /api/products/{slug}/reviews/mine — can this buyer review? have they already?
    [HttpGet("{slug}/reviews/mine")]
    [Authorize]
    public async Task<IActionResult> MyReview(string slug)
    {
        var uid = CurrentUserId;
        if (uid is null) return Unauthorized(new { message = "Please sign in." });

        var product = await _db.Products.AsNoTracking()
            .Where(p => p.Slug == slug && p.IsActive)
            .Select(p => new { p.Id })
            .SingleOrDefaultAsync();
        if (product is null) return NotFound(new { message = "Product not found." });

        var purchased = await HasPurchasedAsync(uid.Value, product.Id);
        var review = await _db.Reviews.AsNoTracking()
            .Where(r => r.ProductId == product.Id && r.UserId == uid)
            .Select(r => new { r.Id, r.Stars, r.Text, r.VideoUrl, r.CreatedAt })
            .SingleOrDefaultAsync();

        return Ok(new { purchased, review });
    }

    // POST /api/products/{slug}/reviews — verified buyers only, one review per product.
    [HttpPost("{slug}/reviews")]
    [Authorize]
    public async Task<IActionResult> CreateReview(string slug, CreateReviewRequest req)
    {
        var uid = CurrentUserId;
        if (uid is null) return Unauthorized(new { message = "Please sign in." });

        var product = await _db.Products.AsNoTracking()
            .Where(p => p.Slug == slug && p.IsActive)
            .Select(p => new { p.Id })
            .SingleOrDefaultAsync();
        if (product is null) return NotFound(new { message = "Product not found." });

        if (req.Stars is < 1 or > 5)
            return BadRequest(new { message = "Please choose a rating from 1 to 5 stars." });

        var text = (req.Text ?? "").Trim();
        if (text.Length == 0)
            return BadRequest(new { message = "Please write a few words about the product." });
        if (text.Length > 2000)
            return BadRequest(new { message = "Review text must be 2000 characters or fewer." });

        var videoUrl = string.IsNullOrWhiteSpace(req.VideoUrl) ? null : req.VideoUrl.Trim();
        if (videoUrl is not null &&
            (!videoUrl.StartsWith("/uploads/videos/", StringComparison.Ordinal) ||
             !VideoExtensions.Contains(Path.GetExtension(videoUrl).ToLowerInvariant())))
            return BadRequest(new { message = "Invalid video reference." });

        if (videoUrl is not null)
        {
            var fileName = Path.GetFileName(videoUrl);
            if (!fileName.StartsWith($"{uid.Value}-", StringComparison.Ordinal) ||
                fileName.Contains("..", StringComparison.Ordinal) ||
                !System.IO.File.Exists(Path.Combine(VideoDirectory(), fileName)))
                return BadRequest(new { message = "Invalid video reference." });
        }

        if (!await HasPurchasedAsync(uid.Value, product.Id))
            return StatusCode(403, new { message = "You can review this product after buying it." });

        if (await _db.Reviews.AnyAsync(r => r.ProductId == product.Id && r.UserId == uid))
            return Conflict(new { message = "You've already reviewed this product." });

        var review = new Review
        {
            ProductId = product.Id,
            UserId = uid.Value,
            Stars = req.Stars,
            Text = text,
            VideoUrl = videoUrl,
        };
        _db.Reviews.Add(review);
        await _db.SaveChangesAsync();

        var userName = await _db.Users
            .Where(u => u.Id == uid)
            .Select(u => u.Name)
            .SingleOrDefaultAsync() ?? "";

        return StatusCode(201, new
        {
            review.Id, review.Stars, review.Text, review.VideoUrl, review.CreatedAt,
            userName
        });
    }

    // POST /api/products/{slug}/reviews/video — multipart clip, verified buyers only.
    [HttpPost("{slug}/reviews/video")]
    [Authorize]
    [EnableRateLimiting("orders")]
    [RequestSizeLimit(MaxVideoBytes + 1_048_576)] // 50 MB clip + multipart overhead
    public async Task<IActionResult> UploadReviewVideo(string slug, IFormFile video)
    {
        var uid = CurrentUserId;
        if (uid is null) return Unauthorized(new { message = "Please sign in." });

        var product = await _db.Products.AsNoTracking()
            .Where(p => p.Slug == slug && p.IsActive)
            .Select(p => new { p.Id })
            .SingleOrDefaultAsync();
        if (product is null) return NotFound(new { message = "Product not found." });

        if (!await HasPurchasedAsync(uid.Value, product.Id))
            return StatusCode(403, new { message = "You can add a video after buying this product." });

        if (video is null || video.Length == 0)
            return BadRequest(new { message = "No video uploaded." });

        var ext = Path.GetExtension(video.FileName).ToLowerInvariant();
        if (!VideoExtensions.Contains(ext))
            return BadRequest(new { message = "Only .mp4, .webm or .mov videos are allowed." });
        if (video.Length > MaxVideoBytes)
            return BadRequest(new { message = "Video must be smaller than 50 MB." });

        if (!await HasValidVideoSignatureAsync(video, ext))
            return BadRequest(new { message = "The uploaded file is not a valid MP4, WebM or MOV video." });

        var dir = VideoDirectory();
        Directory.CreateDirectory(dir);

        // Prefixing with the user id lets CreateReview prove the file was uploaded
        // by this account instead of accepting an arbitrary public URL.
        var name = $"{uid.Value}-{Guid.NewGuid():N}{ext}";
        await using var stream = System.IO.File.Create(Path.Combine(dir, name));
        await video.CopyToAsync(stream);

        return Ok(new { url = $"/uploads/videos/{name}" });
    }

    private string VideoDirectory() => Path.Combine(
        _env.WebRootPath ?? Path.Combine(_env.ContentRootPath, "wwwroot"),
        "uploads", "videos");

    private static async Task<bool> HasValidVideoSignatureAsync(IFormFile video, string ext)
    {
        var header = new byte[12];
        await using var probe = video.OpenReadStream();
        var read = await probe.ReadAsync(header.AsMemory(0, header.Length));
        if (read < 4) return false;

        // MP4 and MOV are ISO base media files: the "ftyp" box starts at byte 4.
        if (ext is ".mp4" or ".mov")
            return read >= 8 &&
                   header[4] == (byte)'f' &&
                   header[5] == (byte)'t' &&
                   header[6] == (byte)'y' &&
                   header[7] == (byte)'p';

        // WebM/Matroska files start with the EBML magic bytes.
        return ext == ".webm" &&
               header[0] == 0x1A &&
               header[1] == 0x45 &&
               header[2] == 0xDF &&
               header[3] == 0xA3;
    }
}
