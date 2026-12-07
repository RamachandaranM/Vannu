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

    public AuthController(AppDbContext db, TokenService tokens, IConfiguration cfg,
        EmailOtpService otp)
    {
        _db = db;
        _tokens = tokens;
        _cfg = cfg;
        _otp = otp;
    }

    private readonly EmailOtpService _otp;

    /// <summary>Creates (or re-opens) an unverified account and emails a 6-digit
    /// code. No session is issued until /verify-otp proves control of the inbox.</summary>
    [HttpPost("register")]
    public async Task<IActionResult> Register(RegisterRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Name) || string.IsNullOrWhiteSpace(req.Email) ||
            string.IsNullOrWhiteSpace(req.Password) || req.Password.Length < 6)
            return BadRequest(new { message = "Name, email and a 6+ character password are required." });

        var email = req.Email.Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        if (user is not null && user.IsEmailVerified)
            return Conflict(new { message = "This email is already registered. Log in instead." });

        if (user is null)
        {
            user = new AppUser
            {
                Name = req.Name.Trim(),
                Email = email,
                Role = "Customer",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password),
                IsEmailVerified = false
            };
            _db.Users.Add(user);
        }
        else
        {
            // Abandoned signup: let the owner retry with fresh details. The account
            // stays unusable until the code sent to this inbox is entered.
            user.Name = req.Name.Trim();
            user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password);
        }
        await _db.SaveChangesAsync();

        var issue = await _otp.IssueAsync(user);

        // A code was issued less than a minute ago; that one is still valid.
        if (issue is null)
            return Ok(new
            {
                requiresVerification = true,
                email = user.Email,
                sent = true,
                message = "We recently sent a code — check your inbox."
            });

        if (!issue.EmailSent)
            return Ok(new
            {
                requiresVerification = true,
                email = user.Email,
                sent = false,
                message = "We couldn't send the verification email. Tap Resend code to try again."
            });

        return Ok(new { requiresVerification = true, email = user.Email, sent = true });
    }

    /// <summary>Confirms the emailed 6-digit code and signs the user in.
    /// The code is validated even for already-verified users — a consumed code
    /// must never turn into a permanent back door.</summary>
    [HttpPost("verify-otp")]
    public async Task<ActionResult<AuthResponse>> VerifyOtp(VerifyOtpRequest req)
    {
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == req.Email.Trim().ToLowerInvariant());
        if (user is null)
            return NotFound(new { message = "No account found for this email." });

        if (string.IsNullOrWhiteSpace(req.Code) || req.Code.Trim().Length != 6)
            return BadRequest(new { message = "Enter the 6-digit code from your email." });

        var error = await _otp.ValidateAsync(user, req.Code);
        if (error is not null)
            return BadRequest(new { message = error });

        if (!user.IsEmailVerified)
        {
            user.IsEmailVerified = true;
            await _db.SaveChangesAsync();
        }

        return Ok(Respond(user));
    }

    /// <summary>Sends a fresh code. Deliberately reads as "sent" even for unknown or
    /// already-verified emails so registration state can't be probed.</summary>
    [HttpPost("resend-otp")]
    public async Task<IActionResult> ResendOtp(ResendOtpRequest req)
    {
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == req.Email.Trim().ToLowerInvariant());
        bool sent = true;

        if (user is not null && !user.IsEmailVerified)
        {
            var issue = await _otp.IssueAsync(user);
            if (issue is null)
                return StatusCode(StatusCodes.Status429TooManyRequests, new
                {
                    message = "A code was just sent — wait a minute before requesting another."
                });
            sent = issue.EmailSent;
        }

        if (!sent)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new
            {
                message = "We couldn't send a verification email right now. Please try again in a moment."
            });

        return Ok(new { sent = true });
    }

    /// <summary>Starts a password reset: emails a 6-digit code to the account.
    /// Deliberately answers "sent" even for unknown emails so accounts can't be
    /// probed; only the owner of the inbox can complete the reset.</summary>
    [HttpPost("forgot-password")]
    public async Task<IActionResult> ForgotPassword(ForgotPasswordRequest req)
    {
        var email = req.Email.Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);

        if (user is not null)
        {
            var issue = await _otp.IssueAsync(user,
                subject: "Your Vannu password reset code",
                purposeLine: "Use this 6-digit code to reset your password:");

            if (issue is null)
                return StatusCode(StatusCodes.Status429TooManyRequests, new
                {
                    message = "A code was just sent — wait a minute before requesting another."
                });
            if (!issue.EmailSent)
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new
                {
                    message = "We couldn't send the reset email right now. Please try again in a moment."
                });
        }

        return Ok(new { sent = true });
    }

    /// <summary>Completes a password reset: the emailed code proves control of the
    /// inbox and is consumed on success, then the password is replaced. The user
    /// signs in normally afterwards (no session is issued here).</summary>
    [HttpPost("reset-password")]
    public async Task<IActionResult> ResetPassword(ResetPasswordRequest req)
    {
        var email = req.Email.Trim().ToLowerInvariant();
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == email);
        if (user is null || string.IsNullOrWhiteSpace(req.NewPassword) || req.NewPassword.Length < 6)
            return BadRequest(new
            {
                message = "Couldn't reset the password — check the code and use at least 6 characters."
            });

        if (string.IsNullOrWhiteSpace(req.Code) || req.Code.Trim().Length != 6)
            return BadRequest(new { message = "Enter the 6-digit code from your email." });

        var error = await _otp.ValidateAsync(user, req.Code);
        if (error is not null)
            return BadRequest(new { message = error });

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.NewPassword);
        user.IsEmailVerified = true;   // inbox ownership proven
        await _db.SaveChangesAsync();

        return Ok(new { message = "Password updated — you can sign in now." });
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest req)
    {
        var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == req.Email.Trim().ToLowerInvariant());
        if (user?.PasswordHash is null || !BCrypt.Net.BCrypt.Verify(req.Password, user.PasswordHash))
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

        var user = await _db.Users.SingleOrDefaultAsync(u => u.GoogleSub == payload.Subject)
                   ?? await _db.Users.SingleOrDefaultAsync(u => u.Email == payload.Email);

        if (user is null)
        {
            user = new AppUser
            {
                Name = payload.Name ?? payload.Email,
                Email = payload.Email,
                Role = "Customer",
                GoogleSub = payload.Subject,
                AvatarUrl = payload.Picture,
                IsEmailVerified = true   // Google already verified this email
            };
            _db.Users.Add(user);
        }
        else
        {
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

    private AuthResponse Respond(AppUser user) =>
        new(_tokens.Create(user),
            new UserDto(user.Id, user.Name, user.Email, user.Phone, user.Role, user.AvatarUrl, null));
}
