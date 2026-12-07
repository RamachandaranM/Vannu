using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Vannu.Api.Services;

namespace Vannu.Api.Controllers;

/// <summary>Public storefront configuration: seller identity, invoice tax settings
/// and shipping fees. Never exposes secrets.</summary>
[ApiController]
[Route("api/store")]
public class StoreController : ControllerBase
{
    private readonly IConfiguration _cfg;
    private readonly StoreProfileService _storeProfile;

    public StoreController(IConfiguration cfg, StoreProfileService storeProfile)
    {
        _cfg = cfg;
        _storeProfile = storeProfile;
    }

    [HttpGet("config")]
    [AllowAnonymous]
    public async Task<IActionResult> Config(CancellationToken ct)
    {
        var profile = await _storeProfile.GetAsync(ct);
        return Ok(new
        {
            name = profile.Name,
            legalName = profile.LegalName,
            address = profile.Address,
            gstin = profile.Gstin,
            fssai = profile.Fssai,
            email = profile.Email,
            phone = profile.Phone,
            state = profile.State,
            gstRate = profile.GstRate,
            hsnCode = profile.HsnCode,
            storeUrl = profile.StoreUrl,
            supportEmail = StoreProfileService.SupportEmailFor(profile),
            instagramUrl = profile.InstagramUrl,
            facebookUrl = profile.FacebookUrl,
            youtubeUrl = profile.YoutubeUrl,
            shipping = _cfg.GetValue("Fees:Shipping", 49m),
            freeShippingOver = _cfg.GetValue("Fees:FreeShippingOver", 500m)
        });
    }
}
