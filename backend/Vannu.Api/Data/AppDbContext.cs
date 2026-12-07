using Microsoft.EntityFrameworkCore;
using Vannu.Api.Models;

namespace Vannu.Api.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<Address> Addresses => Set<Address>();
    public DbSet<EmailOtp> EmailOtps => Set<EmailOtp>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Review> Reviews => Set<Review>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<StoreProfile> StoreProfiles => Set<StoreProfile>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<AppUser>().HasIndex(u => u.Email).IsUnique();
        b.Entity<AppUser>().HasIndex(u => u.GoogleSub);

        b.Entity<EmailOtp>().HasIndex(o => new { o.UserId, o.Consumed });

        b.Entity<Product>().HasIndex(p => p.Slug).IsUnique();
        b.Entity<Product>().Property(p => p.Price).HasPrecision(10, 2);
        b.Entity<Product>().Property(p => p.Mrp).HasPrecision(10, 2);

        b.Entity<Order>().HasIndex(o => o.Ref).IsUnique();
        b.Entity<Order>().HasIndex(o => new { o.UserId, o.IdempotencyKey })
            .IsUnique()
            .HasFilter("[IdempotencyKey] IS NOT NULL");
        b.Entity<Order>().Property(o => o.Subtotal).HasPrecision(10, 2);
        b.Entity<Order>().Property(o => o.Shipping).HasPrecision(10, 2);
        b.Entity<Order>().Property(o => o.CodFee).HasPrecision(10, 2);
        b.Entity<Order>().Property(o => o.Total).HasPrecision(10, 2);

        b.Entity<OrderItem>().Property(i => i.UnitPrice).HasPrecision(10, 2);
        b.Entity<Payment>().Property(p => p.Amount).HasPrecision(10, 2);
        b.Entity<Payment>().Property(p => p.RefundedAmount).HasPrecision(10, 2);
        b.Entity<Review>().HasIndex(r => new { r.ProductId, r.UserId });

        b.Entity<StoreProfile>().Property(p => p.GstRate).HasPrecision(5, 2);
    }
}
