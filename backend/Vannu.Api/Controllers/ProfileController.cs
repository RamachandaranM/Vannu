using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Dtos;
using Vannu.Api.Models;

namespace Vannu.Api.Controllers;

/// <summary>Self-service profile editing and the personal address book:
/// several delivery addresses (Home, Office, Other), exactly one default.</summary>
[ApiController]
[Authorize]
[Route("api/profile")]
public class ProfileController : ControllerBase
{
    private readonly AppDbContext _db;

    public ProfileController(AppDbContext db) => _db = db;

    private int UserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    /* Allowed friendly names for saved addresses. */
    private static readonly string[] Labels = ["Home", "Office", "Other"];
    private const int MAX_ADDRESSES = 10;

    /// <summary>Normalizes a delivery phone to 10 Indian digits (accepts
    /// 91-prefixed / 0-prefixed forms). Courier contact is mandatory.</summary>
    private static (string? Phone, string? Error) NormalizePhone(string? raw)
    {
        var d = new string((raw ?? "").Where(char.IsDigit).ToArray());
        if (d.Length == 12 && d.StartsWith("91")) d = d[2..];
        else if (d.Length == 11 && d.StartsWith("0")) d = d[1..];
        if (d.Length != 10 || d[0] is < '6' or > '9')
            return (null, "Enter a valid 10-digit mobile number for the courier (6–9 start).");
        return (d, null);
    }

    private string? DefaultAddressLine(int userId) =>
        _db.Addresses
            .Where(a => a.UserId == userId && a.IsDefault)
            .Select(a => a.City + ", " + a.State + " – " + a.Zip)
            .SingleOrDefault();

    /* PUT /api/profile — name + phone. Email is the identity and is NOT editable here. */
    [HttpPut]
    public async Task<ActionResult<UserDto>> Update(UpdateProfileRequest req)
    {
        var name = req.Name?.Trim() ?? "";
        if (name.Length is < 2 or > 120)
            return BadRequest(new { message = "Name must be 2–120 characters." });

        // Store digits only (the client validates the 10-digit Indian format).
        var phone = string.IsNullOrWhiteSpace(req.Phone)
            ? null
            : new string(req.Phone.Where(char.IsDigit).ToArray());
        if (phone is { Length: > 0 and < 10 or > 12 })
            return BadRequest(new { message = "Enter a valid phone number or leave it empty." });

        var user = await _db.Users.FindAsync(UserId);
        if (user is null) return Unauthorized();

        user.Name = name;
        user.Phone = string.IsNullOrEmpty(phone) ? null : phone;
        await _db.SaveChangesAsync();

        return Ok(new UserDto(user.Id, user.Name, user.Email, user.Phone, user.Role, user.AvatarUrl,
            DefaultAddressLine(user.Id)));
    }

    /* GET /api/profile/addresses — default first, then oldest first. */
    [HttpGet("addresses")]
    public async Task<ActionResult<IEnumerable<AddressDto>>> Addresses() =>
        Ok(await _db.Addresses
            .Where(a => a.UserId == UserId)
            .OrderByDescending(a => a.IsDefault)
            .ThenBy(a => a.Id)
            .Select(a => new AddressDto(a.Id, a.Label, a.Line1, a.City, a.State, a.Zip, a.Phone, a.IsDefault))
            .ToListAsync());

    /* POST /api/profile/addresses — add. The first address becomes the default
       automatically; otherwise only when the client marks it default. */
    [HttpPost("addresses")]
    public async Task<ActionResult<AddressDto>> Add(SaveAddressRequest req)
    {
        var (label, phone, error) = Validate(req);
        if (error is not null) return BadRequest(new { message = error });

        var count = await _db.Addresses.CountAsync(a => a.UserId == UserId);
        if (count >= MAX_ADDRESSES)
            return BadRequest(new { message = $"You can save up to {MAX_ADDRESSES} addresses. Remove one first." });

        var address = new Address
        {
            UserId = UserId,
            Label = label,
            Line1 = req.Line1.Trim(),
            City = req.City.Trim(),
            State = req.State.Trim(),
            Zip = req.Zip.Trim(),
            Phone = phone,
            IsDefault = count == 0 || req.IsDefault,
        };
        _db.Addresses.Add(address);
        await _db.SaveChangesAsync();

        if (address.IsDefault)
            await ClearDefaultExcept(UserId, address.Id);

        return CreatedAtAction(nameof(Addresses), ToDto(address));
    }

    /* PUT /api/profile/addresses/{id} — edit. */
    [HttpPut("addresses/{id:int}")]
    public async Task<IActionResult> UpdateAddress(int id, SaveAddressRequest req)
    {
        var (label, phone, error) = Validate(req);
        if (error is not null) return BadRequest(new { message = error });

        var address = await OwnedAsync(id);
        if (address is null) return NotFound(new { message = "Address not found." });

        address.Label = label;
        address.Line1 = req.Line1.Trim();
        address.City = req.City.Trim();
        address.State = req.State.Trim();
        address.Zip = req.Zip.Trim();
        address.Phone = phone;
        if (req.IsDefault && !address.IsDefault)
        {
            address.IsDefault = true;
            await ClearDefaultExcept(UserId, address.Id);
        }
        await _db.SaveChangesAsync();
        return Ok(ToDto(address));
    }

    /* PUT /api/profile/addresses/{id}/default — switch the primary address. */
    [HttpPut("addresses/{id:int}/default")]
    public async Task<IActionResult> SetDefault(int id)
    {
        var address = await OwnedAsync(id);
        if (address is null) return NotFound(new { message = "Address not found." });

        address.IsDefault = true;
        await ClearDefaultExcept(UserId, address.Id);
        await _db.SaveChangesAsync();
        return Ok(ToDto(address));
    }

    /* DELETE /api/profile/addresses/{id} — removing the default promotes the
       newest remaining address so a default always exists while any do. */
    [HttpDelete("addresses/{id:int}")]
    public async Task<IActionResult> Delete(int id)
    {
        var address = await OwnedAsync(id);
        if (address is null) return NotFound(new { message = "Address not found." });

        var wasDefault = address.IsDefault;
        _db.Addresses.Remove(address);
        await _db.SaveChangesAsync();

        if (wasDefault)
        {
            var next = await _db.Addresses
                .Where(a => a.UserId == UserId)
                .OrderByDescending(a => a.Id)
                .FirstOrDefaultAsync();
            if (next is not null)
            {
                next.IsDefault = true;
                await _db.SaveChangesAsync();
            }
        }
        return NoContent();
    }

    /* ---------- helpers ---------- */

    private AddressDto ToDto(Address a) =>
        new(a.Id, a.Label, a.Line1, a.City, a.State, a.Zip, a.Phone, a.IsDefault);

    private Task<Address?> OwnedAsync(int id) =>
        _db.Addresses.SingleOrDefaultAsync(a => a.Id == id && a.UserId == UserId);

    private async Task ClearDefaultExcept(int userId, int keepId) =>
        await _db.Addresses
            .Where(a => a.UserId == userId && a.IsDefault && a.Id != keepId)
            .ExecuteUpdateAsync(s => s.SetProperty(a => a.IsDefault, false));

    private (string Label, string Phone, string? Error) Validate(SaveAddressRequest req)
    {
        var label = (req.Label ?? "").Trim();
        if (!Labels.Contains(label))
            return ("", "", "Choose a label: Home, Office or Other.");

        var line1 = (req.Line1 ?? "").Trim();
        var city = (req.City ?? "").Trim();
        var state = (req.State ?? "").Trim();
        if (line1.Length is < 5 or > 250)
            return ("", "", "Address must be 5–250 characters.");
        if (city.Length is < 2 or > 100 || state.Length is < 2 or > 100)
            return ("", "", "City and state are required (2–100 characters each).");
        if (!System.Text.RegularExpressions.Regex.IsMatch(req.Zip?.Trim() ?? "", "^[1-9]\\d{5}$"))
            return ("", "", "Enter a valid 6-digit PIN code.");

        var (phone, phoneError) = NormalizePhone(req.Phone);
        if (phoneError is not null)
            return ("", "", phoneError);

        return (label, phone!, null);
    }
}
