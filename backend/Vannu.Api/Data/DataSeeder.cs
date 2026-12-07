using Microsoft.EntityFrameworkCore;
using Vannu.Api.Models;
using Vannu.Api.Services;

namespace Vannu.Api.Data;

/// <summary>
/// Seeds the first admin account (from configuration) and the catalog.
/// Demo customers are development-only and must never be enabled in production.
/// </summary>
public static class DataSeeder
{
    public static async Task SeedAsync(
        AppDbContext db,
        IConfiguration config,
        ILogger logger,
        CancellationToken ct = default)
    {
        await SeedAdminAsync(db, config, logger, ct);
        await SeedDemoCustomersAsync(db, config, logger, ct);
        await SeedStoreProfileAsync(db, config, logger, ct);
        await SeedCatalogAsync(db, logger, ct);
    }

    private static async Task SeedStoreProfileAsync(
        AppDbContext db, IConfiguration config, ILogger logger, CancellationToken ct)
    {
        if (await db.StoreProfiles.AnyAsync(ct)) return;

        var profile = StoreProfileService.FromConfig(config);
        db.StoreProfiles.Add(profile);

        try
        {
            await db.SaveChangesAsync(ct);
            logger.LogInformation(
                "Seeded the store profile from configuration. Edit it in Admin → Store Profile.");
        }
        catch (DbUpdateException)
        {
            // A second instance may have seeded the singleton at the same time.
            db.Entry(profile).State = EntityState.Detached;
            logger.LogInformation("Store profile was already seeded by another instance.");
        }
    }

    private static async Task SeedAdminAsync(
        AppDbContext db, IConfiguration config, ILogger logger, CancellationToken ct)
    {
        if (await db.Users.AnyAsync(u => u.Role == "Admin", ct)) return;

        var email = (config["Seed:AdminEmail"] ?? "").Trim().ToLowerInvariant();
        var password = config["Seed:AdminPassword"] ?? "";
        if (string.IsNullOrWhiteSpace(email) || string.IsNullOrWhiteSpace(password))
        {
            throw new InvalidOperationException(
                "No admin account exists. Set Seed__AdminEmail and Seed__AdminPassword " +
                "for the first run, then remove them once the account is created.");
        }
        if (password.Length < 8)
            throw new InvalidOperationException("Seed:AdminPassword must be at least 8 characters.");

        // Reuse a matching unverified account instead of hitting the unique email index.
        var admin = await db.Users.SingleOrDefaultAsync(u => u.Email == email, ct);
        if (admin is null)
        {
            admin = new AppUser { Email = email };
            db.Users.Add(admin);
        }

        admin.Name = config["Seed:AdminName"] ?? "Store Admin";
        admin.Phone = config["Seed:AdminPhone"];
        admin.Role = "Admin";
        admin.IsEmailVerified = true;
        admin.PasswordHash = BCrypt.Net.BCrypt.HashPassword(password);

        await db.SaveChangesAsync(ct);
        logger.LogInformation("Seeded the initial admin account {Email}.", email);
    }

    private static async Task SeedDemoCustomersAsync(
        AppDbContext db, IConfiguration config, ILogger logger, CancellationToken ct)
    {
        if (!config.GetValue("Seed:DemoCustomers", false)) return;

        var demo = new[]
        {
            new
            {
                Name = "Kavya R.", Email = "kavya@test.in", Phone = "+91 97401 22004",
                Password = "Kavya@123",
                Address = new Address { Label = "Home", Line1 = "44, 2nd Cross, Indiranagar", City = "Bengaluru", State = "Karnataka", Zip = "560038", Phone = "9740122004", IsDefault = true }
            },
            new
            {
                Name = "Meera J.", Email = "meera@test.in", Phone = "+91 98450 12345",
                Password = "Meera@123",
                Address = new Address { Label = "Home", Line1 = "9, Jubilee Hills", City = "Hyderabad", State = "Telangana", Zip = "500033", Phone = "9845012345", IsDefault = true }
            }
        };

        var added = 0;
        foreach (var customer in demo)
        {
            if (await db.Users.AnyAsync(u => u.Email == customer.Email, ct)) continue;

            db.Users.Add(new AppUser
            {
                Name = customer.Name,
                Email = customer.Email,
                Phone = customer.Phone,
                Role = "Customer",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(customer.Password),
                IsEmailVerified = true,
                Addresses = [customer.Address]
            });
            added++;
        }

        if (added > 0)
        {
            await db.SaveChangesAsync(ct);
            logger.LogInformation("Seeded {Count} demo customer account(s) for development.", added);
        }
    }

    private static async Task SeedCatalogAsync(
        AppDbContext db, ILogger logger, CancellationToken ct)
    {
        if (await db.Products.AnyAsync(ct)) return;

        var products = new List<Product>
        {
            new()
            {
                Slug = "banana", Name = "Banana Powder", Meta = "200g · Raw · No added sugar",
                Price = 299.99m, Mrp = 349.99m, Tag = "Bestseller", Category = "Fruit", Image = "/assets/Bananapowder.jpg",
                ShortDesc = "Stone-ground from sun-ripened Elakki bananas. Stir into milk, smoothies or batter for real fruit flavour.",
                Description = "Our Banana Powder is made from 100% ripe Elakki bananas, gently dehydrated at low temperature and stone-ground to a fine powder. It keeps the natural sweetness, aroma and character of fresh fruit, making it an easy way to add real banana to your day.",
                Ingredients = "100% ripe banana (Musa acuminata)\nNo added sugar\nNo preservatives or additives\nNo maltodextrin or anti-caking agents\nGluten-free & vegan",
                Nutrition = "Energy|368 kcal\nProtein|3.9 g\nCarbohydrates|88.3 g\nSugars (natural)|47.0 g\nDietary Fibre|9.0 g\nPotassium|1491 mg\nVitamin B6|1.2 mg\nFat|1.8 g"
            },
            new()
            {
                Slug = "sugarcane", Name = "Sugarcane Powder", Meta = "200g · Whole cane · No additives",
                Price = 249.99m, Mrp = 299.99m, Tag = "New", Category = "Fruit", Image = "/assets/sugarcanepowder.jpg",
                ShortDesc = "Whole cane powder with a mild caramel note. A natural alternative to refined sugar for tea, coffee and desserts.",
                Description = "Sugarcane Powder is made by slowly drying and milling whole sugarcane. Unlike refined white sugar, it retains the natural molasses, minerals and flavour of the cane, giving your drinks and cooking a gentle caramel depth.",
                Ingredients = "100% whole sugarcane\nNo added sugar or bleaching agents\nNo preservatives\nNo anti-caking agents\nGluten-free & vegan",
                Nutrition = "Energy|387 kcal\nProtein|0.2 g\nCarbohydrates|98.0 g\nSugars (natural)|96.0 g\nCalcium|84 mg\nIron|4.2 mg\nPotassium|320 mg\nFat|0.1 g"
            },
            new()
            {
                Slug = "banana-premium", Name = "Banana Powder Premium", Meta = "500g · Stone-ground",
                Price = 599.99m, Mrp = 699.99m, Tag = "Value", Category = "Fruit", Image = "/assets/grinding.jpg",
                ShortDesc = "Double the quantity, same stone-ground quality. Our 500g pack for daily smoothie drinkers and families.",
                Description = "The Premium pack takes our best-selling Banana Powder and doubles it to 500g. Made from the same sun-ripened Elakki bananas, stone-ground in small batches and packed airtight so it stays fresh from the first scoop to the last.",
                Ingredients = "100% ripe banana (Musa acuminata)\nNo added sugar\nNo preservatives or additives\nNo maltodextrin or anti-caking agents\nGluten-free & vegan",
                Nutrition = "Energy|368 kcal\nProtein|3.9 g\nCarbohydrates|88.3 g\nSugars (natural)|47.0 g\nDietary Fibre|9.0 g\nPotassium|1491 mg\nVitamin B6|1.2 mg\nFat|1.8 g"
            },
            new()
            {
                Slug = "banana-family", Name = "Banana Family Pack", Meta = "1kg · Best value",
                Price = 999.99m, Mrp = 1199.99m, Tag = "Bestseller", Category = "Fruit", Image = "/assets/bananapowder_ad.jpg",
                ShortDesc = "Our 1kg family pack — the best value per gram. Perfect for daily smoothies, baking and the whole family.",
                Description = "The Banana Family Pack is our largest size at 1kg, offering the best value per gram for households that use banana powder daily. Same stone-ground Elakki quality, packed in a resealable family-sized pouch.",
                Ingredients = "100% ripe banana (Musa acuminata)\nNo added sugar\nNo preservatives or additives\nNo maltodextrin or anti-caking agents\nGluten-free & vegan",
                Nutrition = "Energy|368 kcal\nProtein|3.9 g\nCarbohydrates|88.3 g\nSugars (natural)|47.0 g\nDietary Fibre|9.0 g\nPotassium|1491 mg\nVitamin B6|1.2 mg\nFat|1.8 g"
            }
        };

        db.Products.AddRange(products);
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Seeded {Count} catalog products.", products.Count);
    }
}
