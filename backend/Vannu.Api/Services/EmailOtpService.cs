using System.Security.Cryptography;
using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Models;

namespace Vannu.Api.Services;

public record OtpIssueResult(string Code, bool EmailSent);

/// <summary>Email verification codes: 6 digits, 10-minute expiry, 5 wrong attempts,
/// a new code always supersedes the previous one, and resends are throttled
/// to one per minute. Only the SHA-256 hash of the code is stored.</summary>
public sealed class EmailOtpService
{
    public const int TTL_MINUTES = 10;
    public const int RESEND_SECONDS = 60;
    public const int MAX_ATTEMPTS = 5;

    private readonly AppDbContext _db;
    private readonly IEmailSender _mail;
    private readonly ILogger<EmailOtpService> _log;

    public EmailOtpService(AppDbContext db, IEmailSender mail, ILogger<EmailOtpService> log)
    {
        _db = db;
        _mail = mail;
        _log = log;
    }

    private static string Hash(string code) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code))).ToLowerInvariant();

    private static string Generate() => $"{RandomNumberGenerator.GetInt32(0, 1_000_000):D6}";

    /// <summary>Issues a fresh code and emails it. Returns null when the last code
    /// is younger than the resend window — the caller answers 429. The subject and
    /// purpose line are parameterised so the same service drives email verification
    /// and password-reset codes.</summary>
    public async Task<OtpIssueResult?> IssueAsync(AppUser user,
        string? subject = null, string? purposeLine = null)
    {
        subject ??= "Your Vannu verification code";
        purposeLine ??= "Use this 6-digit code to verify your email:";
        var latest = await _db.EmailOtps
            .Where(o => o.UserId == user.Id)
            .OrderByDescending(o => o.CreatedAt)
            .FirstOrDefaultAsync();
        if (latest is not null && (DateTime.UtcNow - latest.CreatedAt).TotalSeconds < RESEND_SECONDS)
            return null;

        var code = Generate();

        // Each new code invalidates the previous unconsumed ones.
        await _db.EmailOtps
            .Where(o => o.UserId == user.Id && !o.Consumed)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.Consumed, true));

        var otp = new EmailOtp
        {
            UserId = user.Id,
            CodeHash = Hash(code),
            ExpiresAt = DateTime.UtcNow.AddMinutes(TTL_MINUTES),
        };
        _db.EmailOtps.Add(otp);
        await _db.SaveChangesAsync();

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
            await _db.SaveChangesAsync();
            return new OtpIssueResult(code, false);
        }
    }

    /// <summary>Validates the user's latest code. Returns null on success, otherwise
    /// a user-friendly error message.</summary>
    public async Task<string?> ValidateAsync(AppUser user, string code)
    {
        var otp = await _db.EmailOtps
            .Where(o => o.UserId == user.Id && !o.Consumed)
            .OrderByDescending(o => o.CreatedAt)
            .FirstOrDefaultAsync();

        if (otp is null || otp.ExpiresAt < DateTime.UtcNow)
            return "This code has expired — request a new one.";
        if (otp.Attempts >= MAX_ATTEMPTS)
            return "Too many wrong attempts — request a new code.";

        if (!string.Equals(otp.CodeHash, Hash(code.Trim())))
        {
            otp.Attempts++;
            await _db.SaveChangesAsync();
            return "That code isn't right. Check the latest email and try again.";
        }

        otp.Consumed = true;
        await _db.SaveChangesAsync();
        return null;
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
