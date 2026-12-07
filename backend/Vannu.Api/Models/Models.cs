namespace Vannu.Api.Models;

public class AppUser
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string? Phone { get; set; }

    /// <summary>BCrypt hash — null for Google-only accounts.</summary>
    public string? PasswordHash { get; set; }
    public string? GoogleSub { get; set; }
    public string? AvatarUrl { get; set; }

    /// <summary>"Customer" | "Admin"</summary>
    public string Role { get; set; } = "Customer";

    /// <summary>Email OTP verification — Google accounts skip it (Google did it).</summary>
    public bool IsEmailVerified { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public ICollection<Address> Addresses { get; set; } = new List<Address>();
    public ICollection<Order> Orders { get; set; } = new List<Order>();
}

/// <summary>A hashed, expiring, single-use email verification code. The plain code
/// is never stored — only its SHA-256 hash — and each new code invalidates the
/// previous one, so only the freshest email can ever be used.</summary>
public class EmailOtp
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }

    public string CodeHash { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }

    /// <summary>Wrong attempts on this code — after 5 the code is dead.</summary>
    public int Attempts { get; set; }
    public bool Consumed { get; set; }
}

public class Address
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Home | Office | Other — a friendly name for the address book.</summary>
    public string Label { get; set; } = "Home";
    public string Line1 { get; set; } = "";
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Zip { get; set; } = "";

    /// <summary>Contact number for the courier, normalized to 10 digits.</summary>
    public string? Phone { get; set; }
    public bool IsDefault { get; set; }
}

/// <summary>
/// Singleton row (Id = 1) with the public seller identity used by the footer,
/// invoices and order emails. Seeded from the Store:* configuration on first
/// run; after that the admin console is the source of truth.
/// </summary>
public class StoreProfile
{
    public int Id { get; set; }

    /// <summary>Storefront brand name, e.g. "Vannu".</summary>
    public string Name { get; set; } = "Vannu";

    /// <summary>Registered legal entity shown on invoices and the copyright line.</summary>
    public string LegalName { get; set; } = "";

    /// <summary>Registered business address (one block, newlines allowed).</summary>
    public string Address { get; set; } = "";

    /// <summary>15-character GSTIN, or empty when the seller is not GST-registered.</summary>
    public string Gstin { get; set; } = "";

    /// <summary>14-digit FSSAI licence number, or empty when not applicable.</summary>
    public string Fssai { get; set; } = "";

    /// <summary>General contact email.</summary>
    public string Email { get; set; } = "";

    /// <summary>Customer-facing phone number.</summary>
    public string Phone { get; set; } = "";

    /// <summary>Seller state used to decide CGST/SGST vs IGST on invoices.</summary>
    public string State { get; set; } = "";

    /// <summary>GST percentage baked into catalog prices (0–28).</summary>
    public decimal GstRate { get; set; } = 5m;

    /// <summary>HSN/SAC code printed on invoices (4–8 digits).</summary>
    public string HsnCode { get; set; } = "";

    /// <summary>Canonical storefront URL used in customer emails.</summary>
    public string StoreUrl { get; set; } = "";

    /// <summary>Support inbox; falls back to <see cref="Email"/> when empty.</summary>
    public string SupportEmail { get; set; } = "";

    /// <summary>Instagram profile URL; the footer icon is hidden when empty.</summary>
    public string InstagramUrl { get; set; } = "";

    /// <summary>Facebook page URL; the footer icon is hidden when empty.</summary>
    public string FacebookUrl { get; set; } = "";

    /// <summary>YouTube channel URL; the footer icon is hidden when empty.</summary>
    public string YoutubeUrl { get; set; } = "";

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Admin who last saved the profile, for display/audit.</summary>
    public string? UpdatedBy { get; set; }
}

public class Product
{
    public int Id { get; set; }

    /// <summary>URL key used by the SPA, e.g. "banana".</summary>
    public string Slug { get; set; } = "";
    public string Name { get; set; } = "";
    public string Meta { get; set; } = "";
    public string? Tag { get; set; }               // Bestseller | New | Value | Limited
    public string Category { get; set; } = "Fruit";// Fruit | Vegetable | Blends
    public decimal Price { get; set; }
    public decimal? Mrp { get; set; }
    public string Image { get; set; } = "";
    public string ShortDesc { get; set; } = "";
    public string Description { get; set; } = "";
    public string? Ingredients { get; set; }       // one per line
    public string? Nutrition { get; set; }         // "Label|Value" per line
    public int Stock { get; set; } = 100;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public ICollection<Review> Reviews { get; set; } = new List<Review>();
    public ICollection<OrderItem> OrderItems { get; set; } = new List<OrderItem>();
}

public class Review
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public Product? Product { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }
    public int Stars { get; set; }                 // 1..5
    public string Text { get; set; } = "";

    /// <summary>Optional uploaded video review — "/uploads/videos/xxx.mp4".</summary>
    public string? VideoUrl { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Order
{
    public int Id { get; set; }

    /// <summary>Public business reference shown to customers, e.g. "VN-1024".</summary>
    public string Ref { get; set; } = "";

    /// <summary>Optional client-generated key that makes order placement retry-safe.
    /// Unique per user; a replay returns the original order instead of charging twice.</summary>
    public string? IdempotencyKey { get; set; }

    /// <summary>Null for guest checkouts (no account) — contact snapshot below keeps the record usable.</summary>
    public int? UserId { get; set; }
    public AppUser? User { get; set; }

    // Contact snapshot from checkout (works for both members and guests)
    public string CustomerName { get; set; } = "";
    public string CustomerEmail { get; set; } = "";
    public string CustomerPhone { get; set; } = "";

    /// <summary>"Processing" | "Shipped" | "Delivered" | "Cancelled"</summary>
    public string Status { get; set; } = "Processing";

    public decimal Subtotal { get; set; }
    public decimal Shipping { get; set; }
    /// <summary>Legacy COD handling fee — always 0 on new orders, kept so historical
    /// cash-on-delivery invoices still show the fee they were charged.</summary>
    public decimal CodFee { get; set; }
    public decimal Total { get; set; }

    // Delivery & billing snapshots (never join via address ids — customer copy is frozen)
    public string DeliveryLine1 { get; set; } = "";
    public string DeliveryCity { get; set; } = "";
    public string DeliveryState { get; set; } = "";
    public string DeliveryZip { get; set; } = "";
    public string BillingLine1 { get; set; } = "";
    public string BillingCity { get; set; } = "";
    public string BillingState { get; set; } = "";
    public string BillingZip { get; set; } = "";

    public DateTime PlacedAt { get; set; } = DateTime.UtcNow;

    /// <summary>True once the reserved stock has been returned (cancel, expiry or a full refund).
    /// Prevents a second restock when several lifecycle paths race.</summary>
    public bool StockRestored { get; set; }

    /// <summary>Set after the order-confirmation email is successfully sent.</summary>
    public DateTime? ConfirmationEmailSentAt { get; set; }

    public ICollection<OrderItem> Items { get; set; } = new List<OrderItem>();
    public Payment? Payment { get; set; }
}

public class OrderItem
{
    public int Id { get; set; }
    public int OrderId { get; set; }
    public Order? Order { get; set; }

    public int ProductId { get; set; }
    public Product? Product { get; set; }

    /// <summary>Catalog slug snapshot so history survives product deletion.</summary>
    public string ProductSlug { get; set; } = "";
    public string ProductName { get; set; } = "";
    public decimal UnitPrice { get; set; }
    public int Qty { get; set; }
}

public class Payment
{
    public int Id { get; set; }
    public int OrderId { get; set; }
    public Order? Order { get; set; }

    /// <summary>"UPI" | "GPay" | "PhonePe" | "Card" | "NetBanking" (legacy rows may say "COD")</summary>
    public string Method { get; set; } = "UPI";
    public string? ProviderOrderId { get; set; }
    public string? ProviderPaymentId { get; set; }
    public decimal Amount { get; set; }

    /// <summary>"Pending" | "Paid" | "Failed" | "RefundPending" | "PartiallyRefunded" | "Refunded"</summary>
    public string Status { get; set; } = "Pending";
    public DateTime? PaidAt { get; set; }

    /// <summary>Razorpay refund id once a refund has been accepted.</summary>
    public string? ProviderRefundId { get; set; }
    public DateTime? RefundedAt { get; set; }
    public decimal? RefundedAmount { get; set; }
}
