using System.Text;

namespace Vannu.Api.Services;

/// <summary>
/// Fails fast when production configuration is missing or still uses a
/// development placeholder. Secrets are never logged — only the setting name.
/// </summary>
public static class StartupValidation
{
    public static void Validate(WebApplicationBuilder builder)
    {
        var cfg = builder.Configuration;
        var env = builder.Environment;
        var errors = new List<string>();

        var connection = cfg.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connection))
            errors.Add("ConnectionStrings:Default is required (set ConnectionStrings__Default).");

        var jwtKey = cfg["Jwt:Key"];
        if (string.IsNullOrWhiteSpace(jwtKey) || Encoding.UTF8.GetByteCount(jwtKey) < 32)
        {
            errors.Add("Jwt:Key must be at least 32 bytes (set Jwt__Key).");
        }
        else if (!env.IsDevelopment() &&
                 (jwtKey.Contains("change-me", StringComparison.OrdinalIgnoreCase) ||
                  jwtKey.Contains("dev-key", StringComparison.OrdinalIgnoreCase)))
        {
            errors.Add("Jwt:Key still contains a development placeholder (set Jwt__Key).");
        }

        if (string.IsNullOrWhiteSpace(cfg["Jwt:Issuer"]))
            errors.Add("Jwt:Issuer is required.");
        if (string.IsNullOrWhiteSpace(cfg["Jwt:Audience"]))
            errors.Add("Jwt:Audience is required.");

        var aesKey = cfg["Crypto:AesKey"];
        if (string.IsNullOrWhiteSpace(aesKey))
        {
            errors.Add("Crypto:AesKey is required (set Crypto__AesKey).");
        }
        else
        {
            try
            {
                var aesBytes = Convert.FromBase64String(aesKey);
                if (aesBytes.Length != 32)
                    errors.Add("Crypto:AesKey must decode to exactly 32 bytes.");
                else if (!env.IsDevelopment() &&
                         aesKey == "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
                    errors.Add("Crypto:AesKey still uses the published development key (rotate it and set Crypto__AesKey).");
            }
            catch (FormatException)
            {
                errors.Add("Crypto:AesKey must be valid base64.");
            }
        }

        if (!env.IsDevelopment())
        {
            var origins = cfg.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
            if (origins.Length == 0)
            {
                errors.Add("Cors:AllowedOrigins must list the deployed SPA origin(s) in production.");
            }
            else
            {
                foreach (var origin in origins)
                {
                    if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
                        uri.Scheme != Uri.UriSchemeHttps)
                    {
                        errors.Add($"Cors:AllowedOrigins entry '{origin}' must be an absolute https URL.");
                    }
                }
            }

            if (cfg.GetValue("Swagger:Enabled", false))
                errors.Add("Swagger:Enabled must be false in production.");
            if (cfg.GetValue("Seed:DemoCustomers", false))
                errors.Add("Seed:DemoCustomers must be false in production.");

            // Registration, password reset and order confirmations all depend on
            // real mail delivery. Without SMTP the sender only writes to a local
            // log, which would silently break account verification in production.
            if (string.IsNullOrWhiteSpace(cfg["Smtp:Host"]) ||
                string.IsNullOrWhiteSpace(cfg["Smtp:User"]) ||
                string.IsNullOrWhiteSpace(cfg["Smtp:Pass"]))
            {
                errors.Add("Smtp:Host, Smtp:User and Smtp:Pass are required outside Development " +
                           "(set Smtp__Host, Smtp__User, Smtp__Pass).");
            }

            // Online payment is the only checkout method, so production needs both
            // API credentials and the webhook signing secret (without it capture and
            // refund confirmations cannot be trusted).
            var rzpKeyId = (cfg["Razorpay:KeyId"] ?? "").Trim();
            var rzpKeySecret = (cfg["Razorpay:KeySecret"] ?? "").Trim();
            var rzpWebhook = (cfg["Razorpay:WebhookSecret"] ?? "").Trim();

            if (string.IsNullOrWhiteSpace(rzpKeyId) || string.IsNullOrWhiteSpace(rzpKeySecret))
                errors.Add("Razorpay:KeyId and Razorpay:KeySecret are required outside Development " +
                           "(set Razorpay__KeyId and Razorpay__KeySecret).");
            if (string.IsNullOrWhiteSpace(rzpWebhook))
                errors.Add("Razorpay:WebhookSecret is required outside Development " +
                           "(set Razorpay__WebhookSecret).");
            if (!string.IsNullOrWhiteSpace(rzpKeyId) &&
                !rzpKeyId.StartsWith("rzp_live_", StringComparison.Ordinal) &&
                !rzpKeyId.StartsWith("rzp_test_", StringComparison.Ordinal))
                errors.Add("Razorpay:KeyId must be a real Razorpay key id (rzp_live_… or rzp_test_…).");
            if (!string.IsNullOrWhiteSpace(rzpKeySecret) &&
                (rzpKeySecret.Contains("change-me", StringComparison.OrdinalIgnoreCase) ||
                 rzpKeySecret.Contains("placeholder", StringComparison.OrdinalIgnoreCase)))
                errors.Add("Razorpay:KeySecret still looks like a placeholder.");
        }

        if (errors.Count > 0)
        {
            throw new InvalidOperationException(
                "Configuration is not production-ready:" +
                Environment.NewLine + " - " + string.Join(Environment.NewLine + " - ", errors));
        }
    }
}
