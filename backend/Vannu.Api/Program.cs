using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using Vannu.Api.Data;
using Vannu.Api.Services;

var builder = WebApplication.CreateBuilder(args);

StartupValidation.Validate(builder);

/* Static root must exist at startup — UseStaticFiles binds an EMPTY web root
   when wwwroot is missing, which would 404 every later admin upload. */
Directory.CreateDirectory(Path.Combine(builder.Environment.ContentRootPath, "wwwroot", "uploads"));

// ---------- Database (SQL Server via EF Core) ----------
builder.Services.AddDbContext<AppDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Default")));

// ---------- MVC + cycle-safe JSON (nav properties → null instead of throws) ----------
builder.Services.AddControllers().AddJsonOptions(o =>
    o.JsonSerializerOptions.ReferenceHandler = System.Text.Json.Serialization.ReferenceHandler.IgnoreCycles);

// ---------- Payload encryption (AES-256-GCM envelope) ----------
builder.Services.AddSingleton<IPayloadCryptoService, AesGcmPayloadCryptoService>();

// ---------- Auth (JWT bearer) ----------
var jwt = builder.Configuration.GetSection("Jwt");
var jwtKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt["Key"]!));

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwt["Issuer"],
            ValidAudience = jwt["Audience"],
            IssuerSigningKey = jwtKey,
            NameClaimType = "name",
            ClockSkew = TimeSpan.FromMinutes(1)
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddScoped<TokenService>();

// ---------- Email (SMTP) + verification codes + order confirmations ----------
// Real SMTP when Smtp:Host + User + Pass are configured; otherwise development
// writes the message to otp-dev.log so the flow still works without credentials.
builder.Services.AddSingleton<IEmailSender, EmailSender>();
builder.Services.AddScoped<EmailOtpService>();
builder.Services.AddScoped<OrderEmailService>();
builder.Services.AddScoped<StoreProfileService>();
builder.Services.AddScoped<OrderLifecycleService>();

// ---------- Razorpay ----------
// One named client keeps the base URL/timeout configurable and avoids socket
// exhaustion. RazorpayService adds Basic auth per request (KeyId:KeySecret).
builder.Services.AddHttpClient("razorpay", c =>
{
    var apiBase = builder.Configuration["Razorpay:ApiBaseUrl"];
    if (string.IsNullOrWhiteSpace(apiBase)) apiBase = "https://api.razorpay.com/v1/";
    if (!apiBase.EndsWith('/')) apiBase += "/";

    c.BaseAddress = new Uri(apiBase);
    c.Timeout = TimeSpan.FromSeconds(
        builder.Configuration.GetValue("Razorpay:TimeoutSeconds", 20));
});
builder.Services.AddScoped<RazorpayService>();

// Cancels unpaid online orders after a timeout and restores their stock.
builder.Services.AddHostedService<PaymentExpiryService>();

// ---------- Rate limiting (per client IP) ----------
// Auth endpoints are the most abused (credential stuffing, OTP spam), followed
// by payment verification. A broad global ceiling catches everything else.
static string ClientKey(HttpContext context) =>
    context.Connection.RemoteIpAddress?.ToString() ?? "unknown";

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, token) =>
    {
        context.HttpContext.Response.Headers.RetryAfter = "60";
        await context.HttpContext.Response.WriteAsJsonAsync(
            new { message = "Too many requests. Please wait a minute and try again." }, token);
    };

    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(context =>
        RateLimitPartition.GetFixedWindowLimiter(
            ClientKey(context),
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 300,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.AddPolicy("auth", context =>
        RateLimitPartition.GetFixedWindowLimiter(
            ClientKey(context),
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.AddPolicy("payments", context =>
        RateLimitPartition.GetFixedWindowLimiter(
            ClientKey(context),
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 30,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.AddPolicy("orders", context =>
        RateLimitPartition.GetFixedWindowLimiter(
            ClientKey(context),
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
});

// ---------- Kestrel: never advertise the server product ----------
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);

// ---------- CORS (SPA dev server + explicit production origins) ----------
// Development accepts loopback + private LAN origins so phones and other PCs
// can browse the Vite dev server. Production accepts only configured HTTPS origins.
static bool AllowedDevOrigin(string origin)
{
    if (!Uri.TryCreate(origin, UriKind.Absolute, out var u))
        return false;
    var host = u.Host.TrimStart('[').TrimEnd(']');
    if (host is "localhost" or "127.0.0.1" or "::1")
        return true;
    var bytes = System.Net.IPAddress.TryParse(host, out var ip) ? ip.GetAddressBytes() : null;
    if (bytes is { Length: 4 } v4)
        return v4[0] == 10 ||
               (v4[0] == 192 && v4[1] == 168) ||
               (v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31);
    if (bytes is { Length: 16 } v6)
        return v6[0] == 0xfd || (v6[0] == 0xfe && v6[1] == 0x80);
    return false;
}

if (builder.Environment.IsDevelopment())
{
    builder.Services.AddCors(o => o.AddPolicy("spa", p => p
        .SetIsOriginAllowed(AllowedDevOrigin)
        .AllowAnyHeader()
        .AllowAnyMethod()));
}
else
{
    var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
    builder.Services.AddCors(o => o.AddPolicy("spa", p => p
        .WithOrigins(origins)
        .AllowAnyHeader()
        .AllowAnyMethod()));
}

// ---------- Swagger (development / explicitly enabled only) ----------
if (builder.Configuration.GetValue("Swagger:Enabled", builder.Environment.IsDevelopment()))
{
    builder.Services.AddEndpointsApiExplorer();
    builder.Services.AddSwaggerGen(c =>
    {
        c.SwaggerDoc("v1", new OpenApiInfo { Title = "Vannu API", Version = "v1" });
        c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
        {
            Name = "Authorization",
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT",
            In = ParameterLocation.Header,
            Description = "Paste the JWT returned by /api/auth/login or /api/auth/google"
        });
        c.AddSecurityRequirement(new OpenApiSecurityRequirement
        {
            {
                new OpenApiSecurityScheme
                {
                    Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
                },
                Array.Empty<string>()
            }
        });
    });
}

var app = builder.Build();

// Surface the mail mode once so a missing App Password is obvious in the logs.
var mail = app.Services.GetRequiredService<IEmailSender>();
app.Logger.LogInformation("Email delivery: {Mode}", mail.Enabled
    ? $"SMTP via {builder.Configuration["Smtp:Host"]}"
    : "SMTP not configured — development emails are written to otp-dev.log");

// ---------- Migrate + seed on startup ----------
using (var scope = app.Services.CreateScope())
{
    // Make missing payment configuration obvious at startup (never log the secrets).
    var razorpay = scope.ServiceProvider.GetRequiredService<RazorpayService>();
    app.Logger.LogInformation("Razorpay: {Status}", razorpay.IsConfigured
        ? $"online payments enabled ({razorpay.PublicKeyId})"
        : "online payments disabled — set Razorpay:KeyId and Razorpay:KeySecret");
    app.Logger.LogInformation("Razorpay webhook: {Status}", razorpay.IsWebhookConfigured
        ? "signature verification enabled"
        : "disabled — set Razorpay:WebhookSecret before adding the webhook in the dashboard");

    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await DatabaseInitializer.InitializeAsync(db, app.Configuration, app.Logger);
    await DataSeeder.SeedAsync(db, app.Configuration, app.Logger);

    // The store profile is now persisted and editable in the admin console;
    // make missing public identity fields visible without failing startup.
    var profile = await scope.ServiceProvider.GetRequiredService<StoreProfileService>()
        .GetAsync();
    if (!app.Environment.IsDevelopment())
    {
        if (string.IsNullOrWhiteSpace(profile.Gstin))
            app.Logger.LogWarning(
                "Store profile: GSTIN is empty — add it in Admin → Store Profile; invoices will omit GST details.");
        if (string.IsNullOrWhiteSpace(profile.Fssai))
            app.Logger.LogWarning(
                "Store profile: FSSAI licence is empty — add it in Admin → Store Profile; invoices will omit the licence.");
        if (string.IsNullOrWhiteSpace(profile.Address))
            app.Logger.LogWarning(
                "Store profile: registered address is empty — add it in Admin → Store Profile.");
        if (string.IsNullOrWhiteSpace(StoreProfileService.SupportEmailFor(profile)))
            app.Logger.LogWarning(
                "Store profile: support email is empty — add it in Admin → Store Profile.");
    }
    else
    {
        app.Logger.LogInformation(
            "Store profile: {Name} (GSTIN {GstinStatus}, FSSAI {FssaiStatus}).",
            profile.Name,
            string.IsNullOrWhiteSpace(profile.Gstin) ? "not set" : "set",
            string.IsNullOrWhiteSpace(profile.Fssai) ? "not set" : "set");
    }
}

// ---------- Error handling ----------
if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();
}
else
{
    app.UseExceptionHandler(errorApp => errorApp.Run(async context =>
    {
        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
        context.Response.ContentType = "application/json";
        await context.Response.WriteAsJsonAsync(new
        {
            message = "The server encountered an error. Please try again later."
        });
    }));
    app.UseHsts();
}

// ---------- Security headers ----------
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    context.Response.Headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
    context.Response.Headers["Cross-Origin-Opener-Policy"] = "same-origin";

    // Swagger UI needs inline assets; API responses don't need a document CSP.
    if (!context.Request.Path.StartsWithSegments("/swagger"))
        context.Response.Headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";

    await next();
});

if (app.Configuration.GetValue("Swagger:Enabled", false))
{
    app.UseSwagger();
    app.UseSwaggerUI(c => c.SwaggerEndpoint("/swagger/v1/swagger.json", "Vannu API v1"));
}

// Serves admin-uploaded product images from wwwroot/uploads
app.UseStaticFiles();

app.UseRouting();
app.UseRateLimiter();
app.UseCors("spa");
app.UseMiddleware<PayloadCryptoMiddleware>();   // decrypt request envelopes / encrypt responses
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapGet("/api/health", () => Results.Ok(new { status = "ok", service = "vannu-api", version = "1.0" }));
app.MapGet("/api/health/ready", async (AppDbContext db, CancellationToken ct) =>
{
    var ready = await db.Database.CanConnectAsync(ct);
    return ready
        ? Results.Ok(new { status = "ready" })
        : Results.Json(new { status = "unavailable" }, statusCode: StatusCodes.Status503ServiceUnavailable);
});

app.Run();
