using System.Security.Cryptography;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Vannu.Api.Services;

namespace Vannu.Api.Tests;

/// <summary>
/// Production startup guard tests. No host is started and no database,
/// Razorpay or SMTP endpoint is contacted; only configuration keys are checked.
/// </summary>
public sealed class StartupValidationTests
{
    [Fact]
    public void Production_WithHardenedConfig_Passes()
    {
        var builder = ProductionBuilder(ValidProductionConfig());

        StartupValidation.Validate(builder);
    }

    [Fact]
    public void Production_RejectsPublishedDefaultsMissingSecretsAndInsecureCors()
    {
        const string publishedCryptoKey = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
        const string sampleDevJwtKey = "dev-key-dev-key-dev-key-dev-key-1234";

        var cfg = ValidProductionConfig();
        cfg["Jwt:Key"] = sampleDevJwtKey;
        cfg["Crypto:AesKey"] = publishedCryptoKey;
        cfg["Cors:AllowedOrigins:0"] = "http://insecure.example";
        cfg["Swagger:Enabled"] = "true";
        cfg["Seed:DemoCustomers"] = "true";
        cfg.Remove("Smtp:Host");
        cfg.Remove("Smtp:User");
        cfg.Remove("Smtp:Pass");
        cfg.Remove("Razorpay:KeyId");
        cfg.Remove("Razorpay:KeySecret");
        cfg.Remove("Razorpay:WebhookSecret");

        var ex = Assert.Throws<InvalidOperationException>(
            () => StartupValidation.Validate(ProductionBuilder(cfg)));

        Assert.Contains("Jwt__Key", ex.Message);
        Assert.Contains("Crypto__AesKey", ex.Message);
        Assert.Contains("Cors:AllowedOrigins", ex.Message);
        Assert.Contains("Swagger:Enabled", ex.Message);
        Assert.Contains("Seed:DemoCustomers", ex.Message);
        Assert.Contains("Smtp__Host", ex.Message);
        Assert.Contains("Razorpay__KeyId", ex.Message);
        Assert.Contains("Razorpay__WebhookSecret", ex.Message);
        Assert.DoesNotContain(sampleDevJwtKey, ex.Message);
        Assert.DoesNotContain(publishedCryptoKey, ex.Message);
    }

    private static Dictionary<string, string?> ValidProductionConfig() => new()
    {
        ["ConnectionStrings:Default"] = "Server=.\\SQLEXPRESS;Database=VannuValidationOnly;Trusted_Connection=True;TrustServerCertificate=True;",
        ["Jwt:Key"] = NewBase64(48),
        ["Jwt:Issuer"] = "Vannu",
        ["Jwt:Audience"] = "Vannu",
        ["Crypto:AesKey"] = NewBase64(32),
        ["Cors:AllowedOrigins:0"] = "https://vannuenterprise.vercel.app",
        ["Smtp:Host"] = "smtp-relay.example",
        ["Smtp:User"] = "smtp-user-placeholder",
        ["Smtp:Pass"] = "not-a-real-smtp-secret",
        ["Razorpay:KeyId"] = "rzp_live_configtest",
        ["Razorpay:KeySecret"] = NewBase64(32),
        ["Razorpay:WebhookSecret"] = NewBase64(32),
    };

    private static WebApplicationBuilder ProductionBuilder(Dictionary<string, string?> cfg)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = Environments.Production,
        });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(cfg);
        return builder;
    }

    private static string NewBase64(int bytes) =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes));
}
