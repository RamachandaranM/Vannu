using System.Net.Mail;
using System.Security.Claims;
using Google.Apis.Auth;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;
using Vannu.Api.Dtos;
using Vannu.Api.Models;
using Vannu.Api.Services;

namespace Vannu.Api.Controllers;

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("auth")]
public class AuthController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly TokenService _tokens;
    private readonly IConfiguration _cfg;
    private readonly TokenRevocationService _revocation;

    public AuthController(AppDbContext db, TokenService tokens, IConfiguration cfg,
        EmailOtpService otp, TokenRevocationService revocation)
    {
        _db = db;
        _tokens = tokens;
        _cfg = cfg;
        _otp = otp;
        _revocation = revocation;
    }

    private readonly EmailOtpService _otp;

    /// <summary>Creates an unverified account (or resumes an abandoned signup) and
    /// emails a purpose-bound 6-digit code. An existing unverified account is never
    /// overwritten here: only the inbox owner can finish that signup, so knowing an
    /// email address is not enough to replace its password. No session is issued
    /// until /verify-otp proves control of the inbox.</summary>
    [HttpPost("register")]
    public async Task<IActionResult> Register(RegisterRequest req)
    {
        var name = (req.Name ?? "").Trim();
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var password = req.Password ?? "";

        if (name.Length is 0 or > 120 ||
            email.Length is 0 or > 254 ||
            !IsValidEmail(email) ||
            password.Length is < 8 or > 128)
            return BadRequest(new
            {
                message = "Enter a valid name, email and a password of 8–128 characters."
            });

        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        if (user is not null && user.IsEmailVerified)
            return Conflict(new { message = "This email is already registered. Log in instead." });

        var isNew = user is null;
        if (user is null)
        {
            user = new AppUser
            {
                Name = name,
                Email = email,
                Role = "Customer",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(password),
                IsEmailVerified = false
            };
            _db.Users.Add(user);

            try
            {
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                // A simultaneous first signup won the unique email index. Use that
                // row, but never mutate its credentials from this request.
                _db.Entry(user).State = EntityState.Detached;
                user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);
                if (user is null) throw;
                isNew = false;
            }
        }

        // Existing unverified accounts keep their original name/password. The
        // person retrying can verify with the original password or use the
        // forgot-password flow after proving inbox ownership.
        var issue = await _otp.IssueAsync(user, EmailOtpService.PurposeEmailVerification);

        if (issue is null)
            return Ok(new
            {
                requiresVerification = true,
                email = user.Email,
                sent = true,
                pendingExisting = !isNew,
                message = "We recently sent a code — check your inbox. If you have a pending signup and don't remember its password, use Forgot password."
            });

        if (!issue.EmailSent)
            return Ok(new
            {
                requiresVerification = true,
                email = user.Email,
                sent = false,
                pendingExisting = !isNew,
                message = "We couldn't send the verification email. Tap Resend code to try again."
            });

        return Ok(new
        {
            requiresVerification = true,
            email = user.Email,
            sent = true,
            pendingExisting = !isNew
        });
    }

    /// <summary>Confirms the emailed 6-digit code and signs the user in.
    /// The code is validated even for already-verified users — a consumed code
    /// must never turn into a permanent back door.</summary>
    [HttpPost("verify-otp")]
    public async Task<ActionResult<AuthResponse>> VerifyOtp(VerifyOtpRequest req)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        // Unknown email and wrong code deliberately look the same: this endpoint
        // must not become an account-existence oracle.
        if (user is null)
            return BadRequest(new
            {
                message = "That code isn't right or has expired. Request a new one."
            });

        if (string.IsNullOrWhiteSpace(req.Code) || req.Code.Trim().Length != 6)
            return BadRequest(new { message = "Enter the 6-digit code from your email." });

        var error = await _otp.ValidateAsync(
            user, EmailOtpService.PurposeEmailVerification, req.Code);
        if (error is not null)
            // Keep one response for missing, expired, consumed and wrong codes so
            // this endpoint doesn't reveal whether an email is registered.
            return BadRequest(new
            {
                message = "That code isn't right or has expired. Request a new one."
            });

        if (!user.IsEmailVerified)
        {
            user.IsEmailVerified = true;
            await _db.SaveChangesAsync();
        }

        return Ok(Respond(user));
    }

    /// <summary>Sends a fresh verification code. The response is intentionally
    /// identical for known, unknown, throttled and already-verified addresses so
    /// registration state cannot be probed. Failures are logged for operators.</summary>
    [HttpPost("resend-otp")]
    public async Task<IActionResult> ResendOtp(ResendOtpRequest req)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        if (user is not null && !user.IsEmailVerified)
        {
            var issue = await _otp.IssueAsync(user, EmailOtpService.PurposeEmailVerification);
            if (issue is { EmailSent: false })
                // Logged inside EmailOtpService; never expose SMTP state to an
                // anonymous caller because that reveals whether the account exists.
                return Ok(new { sent = true });
        }

        return Ok(new { sent = true });
    }

    /// <summary>Starts a password reset. Always answers 200 with the same shape,
    /// whether the address exists, was recently sent a code, or SMTP failed. Only
    /// the inbox owner can complete the reset.</summary>
    [HttpPost("forgot-password")]
    public async Task<IActionResult> ForgotPassword(ForgotPasswordRequest req)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        if (!IsValidEmail(email))
            return Ok(new { sent = true });

        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);
        if (user is not null)
        {
            var issue = await _otp.IssueAsync(
                user,
                EmailOtpService.PurposePasswordReset,
                subject: "Your Vannu password reset code",
                purposeLine: "Use this 6-digit code to reset your password:");
            if (issue is { EmailSent: false })
                // Logged inside EmailOtpService; do not leak account/SMTP state.
                return Ok(new { sent = true });
        }

        return Ok(new { sent = true });
    }

    /// <summary>Completes a password reset: the emailed code proves control of the
    /// inbox and is consumed on success, then the password is replaced. The user
    /// signs in normally afterwards (no session is issued here).</summary>
    [HttpPost("reset-password")]
    public async Task<IActionResult> ResetPassword(ResetPasswordRequest req)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var password = req.NewPassword ?? "";
        var code = (req.Code ?? "").Trim();

        // One response for malformed input, unknown email, wrong/expired code and
        // a weak password, so the reset endpoint doesn't reveal which emails exist.
        IActionResult Invalid() => BadRequest(new
        {
            message = "Couldn't reset the password. Check the code and choose a password of 8–128 characters."
        });

        if (password.Length is < 8 or > 128 || code.Length != 6)
            return Invalid();

        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);
        if (user is null)
            return Invalid();

        var error = await _otp.ValidateAsync(
            user, EmailOtpService.PurposePasswordReset, code);
        if (error is not null)
            return Invalid();

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(password);
        user.IsEmailVerified = true;   // inbox ownership proven
        await _db.SaveChangesAsync();

        return Ok(new { message = "Password updated — you can sign in now." });
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest req)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        // Always run BCrypt so unknown-email and wrong-password responses have
        // similar timing characteristics. Google-only accounts have no hash and
        // are rejected by the password path.
        var hash = user?.PasswordHash ?? DummyPasswordHash;
        var passwordOk = BCrypt.Net.BCrypt.Verify(req.Password ?? "", hash);
        if (user?.PasswordHash is null || !passwordOk)
            return Unauthorized(new { message = "Invalid email or password." });

        if (!user.IsEmailVerified)
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Verify your email before signing in. Enter the code we emailed you, or resend one.",
                requiresVerification = true,
                email = user.Email
            });

        return Ok(Respond(user));
    }

    /// <summary>Server-side verified Google Login: the SPA posts the raw GIS ID token here.</summary>
    [HttpPost("google")]
    public async Task<ActionResult<AuthResponse>> Google(GoogleLoginRequest req)
    {
        var clientId = _cfg["Google:ClientId"];
        if (string.IsNullOrWhiteSpace(clientId))
            return BadRequest(new { message = "Google sign-in is not configured on the server." });

        GoogleJsonWebSignature.Payload payload;
        try
        {
            payload = await GoogleJsonWebSignature.ValidateAsync(req.IdToken,
                new GoogleJsonWebSignature.ValidationSettings { Audience = [clientId] });
        }
        catch (Exception)
        {
            return Unauthorized(new { message = "Invalid Google token." });
        }

        // An unverified Google email must never create or link an account.
        if (payload.EmailVerified != true || string.IsNullOrWhiteSpace(payload.Email))
            return Unauthorized(new { message = "Google has not verified this email address." });

        var email = payload.Email.Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.GoogleSub == payload.Subject)
                   ?? await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        if (user is null)
        {
            user = new AppUser
            {
                Name = string.IsNullOrWhiteSpace(payload.Name) ? email : payload.Name.Trim(),
                Email = email,
                Role = "Customer",
                GoogleSub = payload.Subject,
                AvatarUrl = payload.Picture,
                IsEmailVerified = true   // Google already verified this email
            };
            _db.Users.Add(user);
        }
        else
        {
            if (!string.IsNullOrWhiteSpace(user.GoogleSub) &&
                !string.Equals(user.GoogleSub, payload.Subject, StringComparison.Ordinal))
                return Conflict(new { message = "This email is already linked to another Google account." });

            user.GoogleSub ??= payload.Subject;
            user.AvatarUrl ??= payload.Picture;
            user.IsEmailVerified = true; // upgrading an OTP-pending account via Google
        }

        await _db.SaveChangesAsync();
        return Ok(Respond(user));
    }

    [Authorize]
    [HttpGet("me")]
    public async Task<ActionResult<UserDto>> Me()
    {
        var id = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
        var user = await _db.Users.FindAsync(id);
        if (user is null) return Unauthorized();

        var profile = await _db.Addresses
            .Where(a => a.UserId == user.Id && a.IsDefault)
            .Select(a => a.City + ", " + a.State + " – " + a.Zip)
            .SingleOrDefaultAsync();

        return Ok(new UserDto(user.Id, user.Name, user.Email, user.Phone, user.Role, user.AvatarUrl, profile));
    }

    /// <summary>Revokes the caller's JWT on this server until its natural expiry.
    /// The SPA also clears its local copy; this makes a copied token stop working.</summary>
    [HttpPost("logout")]
    [Authorize]
    public IActionResult Logout()
    {
        var jti = User.FindFirstValue("jti");
        if (!string.IsNullOrWhiteSpace(jti))
            _revocation.Revoke(jti, TokenRevocationService.TokenExpiry(User));
        return NoContent();
    }

    private AuthResponse Respond(AppUser user) =>
        new(_tokens.Create(user),
            new UserDto(user.Id, user.Name, user.Email, user.Phone, user.Role, user.AvatarUrl, null));

    private static readonly string DummyPasswordHash =
        BCrypt.Net.BCrypt.HashPassword("vannu-invalid-password");

    private static bool IsValidEmail(string email)
    {
        if (email.Length is 0 or > 254) return false;
        try
        {
            var parsed = new MailAddress(email);
            return string.Equals(parsed.Address, email, StringComparison.OrdinalIgnoreCase);
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
