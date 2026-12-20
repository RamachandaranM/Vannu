using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.IdentityModel.Tokens;
using Vannu.Api.Models;

namespace Vannu.Api.Services;

public sealed class TokenService
{
    // The role claim is a UI hint; Program.cs's OnTokenValidated event reloads
    // the current role from the database on every request. pwd_stamp binds the
    // token to the current password hash, so a password reset invalidates every
    // outstanding JWT immediately (including a stolen one) without a schema change.
    private readonly IConfiguration _cfg;

    public TokenService(IConfiguration cfg) => _cfg = cfg;

    public static string PasswordStamp(string? passwordHash) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(passwordHash ?? ""))).ToLowerInvariant();

    public static bool PasswordStampMatches(string? passwordHash, string? stamp)
    {
        if (string.IsNullOrWhiteSpace(stamp)) return false;
        var expected = Encoding.ASCII.GetBytes(PasswordStamp(passwordHash));
        var actual = Encoding.ASCII.GetBytes(stamp);
        return expected.Length == actual.Length &&
               CryptographicOperations.FixedTimeEquals(expected, actual);
    }

    public string Create(AppUser user)
    {
        var jwt = _cfg.GetSection("Jwt");
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Email, user.Email),
            new(ClaimTypes.Role, user.Role),
            new("name", user.Name),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N")),
            new("pwd_stamp", PasswordStamp(user.PasswordHash))
        };

        var creds = new SigningCredentials(
            new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt["Key"]!)),
            SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: jwt["Issuer"],
            audience: jwt["Audience"],
            claims: claims,
            expires: DateTime.UtcNow.AddDays(Math.Clamp(jwt.GetValue("ExpiryDays", 1), 1, 7)),
            signingCredentials: creds);

        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
