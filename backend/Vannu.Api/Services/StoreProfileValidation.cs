using System.Text.RegularExpressions;
using Vannu.Api.Dtos;

namespace Vannu.Api.Services;

/// <summary>
/// Normalises and validates admin-entered seller identity values. Blank optional
/// values are allowed — the storefront hides them rather than inventing details.
/// </summary>
public static partial class StoreProfileValidation
{
    private const string Base36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

    public static bool TryNormalize(
        SaveStoreProfileRequest? req,
        out SaveStoreProfileRequest value,
        out List<string> errors)
    {
        errors = [];

        var name = Clean(req?.Name);
        var legalName = Clean(req?.LegalName);
        var address = Clean(req?.Address);
        var gstin = Clean(req?.Gstin).Replace(" ", "").Replace("-", "").ToUpperInvariant();
        var fssai = new string(Clean(req?.Fssai).Where(c => !char.IsWhiteSpace(c) && c != '-').ToArray());
        var email = Clean(req?.Email);
        var phone = Clean(req?.Phone);
        var state = Clean(req?.State);
        var gstRate = req?.GstRate ?? 5m;
        var hsn = new string(Clean(req?.HsnCode)
            .Where(c => !char.IsWhiteSpace(c) && c != '.').ToArray());
        var storeUrl = Clean(req?.StoreUrl);
        var supportEmail = Clean(req?.SupportEmail);
        var instagramUrl = Clean(req?.InstagramUrl);
        var facebookUrl = Clean(req?.FacebookUrl);
        var youtubeUrl = Clean(req?.YoutubeUrl);

        if (name.Length == 0)
            errors.Add("Store name is required.");
        else if (name.Length > 100)
            errors.Add("Store name must be 100 characters or fewer.");

        if (legalName.Length > 160)
            errors.Add("Legal name must be 160 characters or fewer.");

        if (address.Length > 500)
            errors.Add("Registered address must be 500 characters or fewer.");

        if (gstin.Length > 0 && !IsValidGstin(gstin))
            errors.Add("GSTIN must be a valid 15-character number with a correct check digit.");

        if (fssai.Length > 0 && !FssaiRegex().IsMatch(fssai))
            errors.Add("FSSAI licence must be a 14-digit number.");

        if (email.Length > 0 && !IsEmail(email))
            errors.Add("Contact email is not a valid email address.");

        if (supportEmail.Length > 0 && !IsEmail(supportEmail))
            errors.Add("Support email is not a valid email address.");

        if (phone.Length > 0 && !IsPhone(phone))
            errors.Add("Phone must contain 7–15 digits and only digits, spaces, +, -, or parentheses.");

        if (state.Length > 100)
            errors.Add("State must be 100 characters or fewer.");

        if (gstRate is < 0m or > 28m)
            errors.Add("GST rate must be between 0 and 28 percent.");

        if (hsn.Length > 0 && !HsnRegex().IsMatch(hsn))
            errors.Add("HSN/SAC code must contain 4–8 digits.");

        if (storeUrl.Length > 0)
        {
            if (storeUrl.Length > 300 ||
                storeUrl.Any(char.IsWhiteSpace) ||
                !Uri.TryCreate(storeUrl, UriKind.Absolute, out var uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                errors.Add("Store URL must be a full http:// or https:// address.");
            }
        }

        // Social links point at the matching platform; an empty value hides the icon.
        if (!IsSocialUrl(instagramUrl, "instagram.com"))
            errors.Add("Instagram URL must be a full instagram.com link.");

        if (!IsSocialUrl(facebookUrl, "facebook.com", "fb.com", "fb.me"))
            errors.Add("Facebook URL must be a full facebook.com link.");

        if (!IsSocialUrl(youtubeUrl, "youtube.com", "youtu.be"))
            errors.Add("YouTube URL must be a full youtube.com link.");

        value = new SaveStoreProfileRequest(
            name,
            legalName,
            address,
            gstin,
            fssai,
            email,
            phone,
            state,
            Math.Round(gstRate, 2),
            hsn,
            storeUrl,
            supportEmail,
            instagramUrl,
            facebookUrl,
            youtubeUrl);

        return errors.Count == 0;
    }

    private static bool IsValidGstin(string gstin)
    {
        if (!GstinRegex().IsMatch(gstin)) return false;

        // GSTIN check digit: alternate characters are doubled, then base-36
        // quotient + remainder are summed and subtracted from 36.
        var sum = 0;
        for (var i = 0; i < 14; i++)
        {
            var code = Base36.IndexOf(gstin[i]);
            if (i % 2 == 1) code *= 2;
            sum += code / 36 + code % 36;
        }

        var expected = Base36[(36 - sum % 36) % 36];
        return gstin[14] == expected;
    }

    private static bool IsEmail(string value) =>
        value.Length <= 254 && EmailRegex().IsMatch(value);

    private static bool IsPhone(string value)
    {
        if (value.Length > 20 || !PhoneRegex().IsMatch(value)) return false;
        var digits = value.Count(char.IsDigit);
        return digits is >= 7 and <= 15;
    }

    /// <summary>Blank is allowed; otherwise an http(s) URL on an allowed host
    /// (the host itself or any subdomain of it).</summary>
    private static bool IsSocialUrl(string value, params string[] allowedHosts)
    {
        if (value.Length == 0) return true;
        if (value.Length > 300 || value.Any(char.IsWhiteSpace)) return false;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)) return false;
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return false;

        return allowedHosts.Any((host) =>
            uri.Host.Equals(host, StringComparison.OrdinalIgnoreCase) ||
            uri.Host.EndsWith("." + host, StringComparison.OrdinalIgnoreCase));
    }

    private static string Clean(string? value) => (value ?? "").Trim();

    [GeneratedRegex(@"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")]
    private static partial Regex GstinRegex();

    [GeneratedRegex(@"^[0-9]{14}$")]
    private static partial Regex FssaiRegex();

    [GeneratedRegex(@"^[0-9]{4,8}$")]
    private static partial Regex HsnRegex();

    [GeneratedRegex(@"^[0-9+()\-\s]+$")]
    private static partial Regex PhoneRegex();

    [GeneratedRegex(@"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$")]
    private static partial Regex EmailRegex();
}
