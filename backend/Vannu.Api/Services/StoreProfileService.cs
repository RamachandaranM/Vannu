using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Dtos;
using Vannu.Api.Models;

namespace Vannu.Api.Services;

/// <summary>
/// Reads and writes the single persisted store profile. The configuration
/// section is only a first-run seed: once the row exists the admin console is
/// the source of truth, so clearing a field in the UI really clears it.
/// </summary>
public sealed class StoreProfileService
{
    private readonly AppDbContext _db;
    private readonly IConfiguration _cfg;

    public StoreProfileService(AppDbContext db, IConfiguration cfg)
    {
        _db = db;
        _cfg = cfg;
    }

    public async Task<StoreProfile> GetAsync(CancellationToken ct = default)
    {
        var profile = await _db.StoreProfiles.AsNoTracking()
            .OrderBy(p => p.Id)
            .FirstOrDefaultAsync(ct);
        return profile ?? FromConfig(_cfg);
    }

    public async Task<StoreProfile> SaveAsync(
        SaveStoreProfileRequest req,
        string? updatedBy,
        CancellationToken ct = default)
    {
        var profile = await _db.StoreProfiles
            .OrderBy(p => p.Id)
            .FirstOrDefaultAsync(ct);
        if (profile is null)
        {
            profile = new StoreProfile { Id = 1 };
            _db.StoreProfiles.Add(profile);
        }

        profile.Name = req.Name;
        profile.LegalName = req.LegalName;
        profile.Address = req.Address;
        profile.Gstin = req.Gstin;
        profile.Fssai = req.Fssai;
        profile.Email = req.Email;
        profile.Phone = req.Phone;
        profile.State = req.State;
        profile.GstRate = req.GstRate ?? 5m;
        profile.HsnCode = req.HsnCode;
        profile.StoreUrl = req.StoreUrl;
        profile.SupportEmail = req.SupportEmail;
        profile.InstagramUrl = req.InstagramUrl;
        profile.FacebookUrl = req.FacebookUrl;
        profile.YoutubeUrl = req.YoutubeUrl;
        profile.UpdatedAt = DateTime.UtcNow;
        profile.UpdatedBy = updatedBy;

        await _db.SaveChangesAsync(ct);
        return profile;
    }

    /// <summary>Public support inbox: the dedicated address, else the general one.</summary>
    public static string SupportEmailFor(StoreProfile profile) =>
        string.IsNullOrWhiteSpace(profile.SupportEmail) ? profile.Email : profile.SupportEmail;

    /// <summary>Builds the first-run seed from the Store:* configuration section.</summary>
    public static StoreProfile FromConfig(IConfiguration cfg)
    {
        var store = cfg.GetSection("Store");
        var email = Clean(store["Email"]);
        var support = Clean(store["SupportEmail"]);

        return new StoreProfile
        {
            Name = Clean(store["Name"]) is { Length: > 0 } name ? name : "Vannu",
            LegalName = Clean(store["LegalName"]),
            Address = Clean(store["Address"]),
            Gstin = Clean(store["Gstin"]).ToUpperInvariant(),
            Fssai = Clean(store["Fssai"]),
            Email = email,
            Phone = Clean(store["Phone"]),
            State = Clean(store["State"]),
            GstRate = store.GetValue("GstRate", 5m),
            HsnCode = Clean(store["HsnCode"]),
            StoreUrl = Clean(store["StoreUrl"]),
            SupportEmail = support.Length > 0 ? support : email,
            InstagramUrl = Clean(store["InstagramUrl"]),
            FacebookUrl = Clean(store["FacebookUrl"]),
            YoutubeUrl = Clean(store["YoutubeUrl"])
        };
    }

    private static string Clean(string? value) => (value ?? "").Trim();
}
