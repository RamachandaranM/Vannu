using System.Security.Cryptography;
using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Models;

namespace Vannu.Api.Services;

public record OtpIssueResult(string Code, bool EmailSent);

/// <summary>Email codes: 6 digits, 10-minute expiry, 5 wrong attempts, a new code
/// always supersedes the previous one, and resends are throttled to one per minute.
/// Codes are purpose-bound (verification vs password reset) and stored only as an
/// HMAC-SHA256 digest under the server's JWT key, so a database leak alone does not
/// allow offline guessing of six-digit codes.</summary>
public sealed class EmailOtpService
{
    public const int TTL_MINUTES = 10;
    public const int RESEND_SECONDS = 60;
    public const int MAX_ATTEMPTS = 5;

    public const string PurposeEmailVerification = "email_verification";
    public const string PurposePasswordReset = "password_reset";

    private readonly AppDbContext _db;
    private readonly IEmailSender _mail;
    private readonly ILogger<EmailOtpService> _log;
    private readonly byte[] _hashKey;

    public EmailOtpService(
        AppDbContext db,
        IEmailSender mail,
        IConfiguration cfg,
        ILogger<EmailOtpService> log)
    {
        _db = db;
        _mail = mail;
        _log = log;

        var key = cfg["Jwt:Key"];
        if (string.IsNullOrWhiteSpace(key))
            throw new InvalidOperationException("Jwt:Key is required to hash email codes.");
        _hashKey = Encoding.UTF8.GetBytes(key);
    }

    private string Hash(string purpose, string code)
    {
        using var hmac = new HMACSHA256(_hashKey);
        var bytes = Encoding.UTF8.GetBytes($"{purpose}\n{code}");
        return Convert.ToHexString(hmac.ComputeHash(bytes)).ToLowerInvariant();
    }

    private static string Generate() => $"{RandomNumberGenerator.GetInt32(0, 1_000_000):D6}";

    /// <summary>Issues a fresh code and emails it. Returns null when the last
    /// unconsumed code is younger than the resend window — the caller answers 429.
    /// The purpose is bound into the digest so a verification code can never be
    /// replayed on the password-reset endpoint (or vice versa).</summary>
    public async Task<OtpIssueResult?> IssueAsync(
        AppUser user,
        string purpose,
        string? subject = null,
        string? purposeLine = null,
        CancellationToken ct = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(purpose);

        if (string.Equals(purpose, PurposeEmailVerification, StringComparison.Ordinal))
        {
            subject ??= "Your Vannu verification code";
            purposeLine ??= "Use this 6-digit code to verify your email:";
        }
        else if (string.Equals(purpose, PurposePasswordReset, StringComparison.Ordinal))
        {
            subject ??= "Your Vannu password reset code";
            purposeLine ??= "Use this 6-digit code to reset your password:";
        }
        else
        {
            subject ??= "Your Vannu security code";
            purposeLine ??= "Use this 6-digit code to continue:";
        }

        var latest = await _db.EmailOtps.AsNoTracking()
            .Where(o => o.UserId == user.Id && !o.Consumed)
            .OrderByDescending(o => o.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (latest is not null &&
            (DateTime.UtcNow - latest.CreatedAt).TotalSeconds < RESEND_SECONDS)
            return null;

        var code = Generate();

        // Each new code invalidates the previous unconsumed ones, including codes
        // issued for another purpose.
        await _db.EmailOtps
            .Where(o => o.UserId == user.Id && !o.Consumed)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.Consumed, true), ct);

        var otp = new EmailOtp
        {
            UserId = user.Id,
            CodeHash = Hash(purpose, code),
            ExpiresAt = DateTime.UtcNow.AddMinutes(TTL_MINUTES),
        };
        _db.EmailOtps.Add(otp);
        await _db.SaveChangesAsync(ct);

        try
        {
            await _mail.SendAsync(user.Email, subject, Body(user.Name, code, purposeLine));
            return new OtpIssueResult(code, true);
        }
        catch (Exception ex)
        {
            // A dead SMTP server must not become a 500 on every register attempt —
            // drop the undelivered code (so an immediate resend isn't throttled)
            // and let the caller answer with an actionable error.
            _log.LogError(ex, "Verification email to {Email} failed", user.Email);
            _db.EmailOtps.Remove(otp);
            await _db.SaveChangesAsync(ct);
            return new OtpIssueResult(code, false);
        }
    }

    /// <summary>Validates the user's latest code for one purpose. Wrong attempts
    /// are incremented with an atomic conditional UPDATE, and the successful
    /// consume is also conditional, so concurrent guesses cannot bypass the
    /// five-attempt ceiling or reuse a consumed code.</summary>
    public async Task<string?> ValidateAsync(
        AppUser user,
        string purpose,
        string code,
        CancellationToken ct = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(purpose);

        var now = DateTime.UtcNow;
        var otp = await _db.EmailOtps.AsNoTracking()
            .Where(o => o.UserId == user.Id && !o.Consumed)
            .OrderByDescending(o => o.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (otp is null || otp.ExpiresAt < now)
            return "This code has expired — request a new one.";
        if (otp.Attempts >= MAX_ATTEMPTS)
            return "Too many wrong attempts — request a new code.";

        var supplied = code.Trim();
        var expected = Hash(purpose, supplied);
        if (!FixedTimeEquals(otp.CodeHash, expected))
        {
            // The WHERE clause is the race guard: at most five wrong guesses can
            // increment this row, even if they arrive at exactly the same time.
            await _db.EmailOtps
                .Where(o => o.Id == otp.Id &&
                            !o.Consumed &&
                            o.Attempts < MAX_ATTEMPTS)
                .ExecuteUpdateAsync(
                    s => s.SetProperty(o => o.Attempts, o => o.Attempts + 1), ct);

            return "That code isn't right. Check the latest email and try again.";
        }

        var consumed = await _db.EmailOtps
            .Where(o => o.Id == otp.Id &&
                        !o.Consumed &&
                        o.Attempts < MAX_ATTEMPTS &&
                        o.ExpiresAt > now &&
                        o.CodeHash == expected)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.Consumed, true), ct);

        return consumed == 1
            ? null
            : "That code isn't right or has expired. Request a new one.";
    }

    private static bool FixedTimeEquals(string left, string right)
    {
        var a = Encoding.ASCII.GetBytes(left);
        var b = Encoding.ASCII.GetBytes(right);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }

    private static string Body(string name, string code, string purposeLine) => $@"
<div style=""font-family:Segoe UI,Arial,sans-serif;max-width:480px;margin:auto;padding:28px;border:1px solid #e5e7eb;border-radius:16px"">
  <h2 style=""color:#1f9d3f;margin:0 0 10px"">Vannu</h2>
  <p style=""margin:0 0 6px"">Hi {WebUtility.HtmlEncode(name)},</p>
  <p style=""margin:0 0 4px"">{WebUtility.HtmlEncode(purposeLine)}</p>
  <p style=""font-size:34px;letter-spacing:8px;font-weight:800;margin:14px 0;color:#111827"">{code}</p>
  <p style=""color:#6b7280;font-size:13px;margin:0"">The code expires in {TTL_MINUTES} minutes.
    If you didn't create a Vannu account, you can safely ignore this email.</p>
</div>";
}
