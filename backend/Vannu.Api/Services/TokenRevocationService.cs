using System.Collections.Concurrent;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;

namespace Vannu.Api.Services;

/// <summary>
/// Process-local JWT logout denylist keyed by the token's jti. Entries expire
/// when the token itself would expire, so the table can never grow unbounded.
/// Tokens are also bound to the current password hash and database role, which
/// handles password reset and role changes across restarts; a shared cache
/// (e.g. Redis) would be needed for logout durability across multiple instances.
/// </summary>
public sealed class TokenRevocationService
{
    private readonly ConcurrentDictionary<string, DateTimeOffset> _revoked = new(StringComparer.Ordinal);
    private long _nextCleanupTicks;

    public void Revoke(string jti, DateTimeOffset expiresAt)
    {
        if (string.IsNullOrWhiteSpace(jti)) return;
        var now = DateTimeOffset.UtcNow;
        Cleanup(now);
        _revoked[jti] = expiresAt > now ? expiresAt : now.AddMinutes(1);
    }

    public bool IsRevoked(string jti)
    {
        if (string.IsNullOrWhiteSpace(jti)) return true;
        var now = DateTimeOffset.UtcNow;
        Cleanup(now);
        if (!_revoked.TryGetValue(jti, out var expiresAt)) return false;
        if (expiresAt <= now)
        {
            _revoked.TryRemove(jti, out _);
            return false;
        }
        return true;
    }

    private void Cleanup(DateTimeOffset now)
    {
        var nowTicks = now.UtcTicks;
        var last = Interlocked.Read(ref _nextCleanupTicks);
        if (nowTicks - last < TimeSpan.TicksPerMinute ||
            Interlocked.CompareExchange(ref _nextCleanupTicks, nowTicks, last) != last)
            return;

        foreach (var pair in _revoked)
        {
            if (pair.Value <= now)
                _revoked.TryRemove(pair.Key, out _);
        }
    }

    public static DateTimeOffset TokenExpiry(ClaimsPrincipal principal)
    {
        var exp = principal.FindFirstValue(JwtRegisteredClaimNames.Exp);
        if (long.TryParse(exp, out var seconds))
        {
            try
            {
                return DateTimeOffset.FromUnixTimeSeconds(seconds);
            }
            catch (ArgumentOutOfRangeException)
            {
                // Fall through to the short default.
            }
        }
        return DateTimeOffset.UtcNow.AddDays(1);
    }
}
