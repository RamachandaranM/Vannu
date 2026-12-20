using System.Collections.Concurrent;
using System.Net;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Vannu.Api.Services;

namespace Vannu.Api.Tests;

public sealed record SentEmail(string To, string Subject, string Body);

public sealed class CapturingEmailSender : IEmailSender
{
    private readonly ConcurrentQueue<SentEmail> _emails = new();

    public bool Enabled => true;

    public IReadOnlyList<SentEmail> Snapshot() => _emails.ToArray();

    public Task SendAsync(string to, string subject, string htmlBody)
    {
        _emails.Enqueue(new SentEmail(to, subject, htmlBody));
        return Task.CompletedTask;
    }

    public string LatestCode(string to, string subjectContains)
    {
        foreach (var email in _emails.Reverse())
        {
            if (!string.Equals(email.To, to, StringComparison.OrdinalIgnoreCase) ||
                !email.Subject.Contains(subjectContains, StringComparison.OrdinalIgnoreCase))
                continue;

            // The OTP is rendered as the only text node containing exactly six digits.
            // Do not scan loose six-digit hex colours from the inline CSS.
            var match = Regex.Match(email.Body, @">(\d{6})<");
            if (match.Success) return match.Groups[1].Value;
        }
        throw new InvalidOperationException($"No 6-digit code email found for {to} / '{subjectContains}'.");
    }

    public int Count(string to, string subjectContains) =>
        _emails.Count(e =>
            string.Equals(e.To, to, StringComparison.OrdinalIgnoreCase) &&
            e.Subject.Contains(subjectContains, StringComparison.OrdinalIgnoreCase));
}

/// <summary>
/// The integration suite makes many requests from one TestServer connection,
/// whose RemoteIpAddress would otherwise be null for every request and share a
/// single rate-limit partition. Give each request a distinct loopback address
/// so the suite exercises the API rather than its own client-IP limit.
/// </summary>
public sealed class DistinctTestClientIpFilter : IStartupFilter
{
    private static int _next;

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(async (context, nextMiddleware) =>
        {
            var n = Interlocked.Increment(ref _next);
            context.Connection.RemoteIpAddress = IPAddress.Parse($"127.0.0.{1 + (Math.Abs(n) % 250)}");
            await nextMiddleware();
        });
        next(app);
    };
}

public sealed class TestApiFactory : WebApplicationFactory<Program>
{
    private readonly CapturingEmailSender _emails;

    public TestApiFactory(CapturingEmailSender emails) => _emails = emails;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IEmailSender>();
            services.AddSingleton<IEmailSender>(_emails);
            services.AddSingleton<IStartupFilter, DistinctTestClientIpFilter>();
        });
    }
}

public sealed class ApiTestHost : IAsyncDisposable
{
    // Test-only values, never used outside this throwaway database.
    public const string AdminEmail = "integration-admin@example.invalid";
    public const string AdminPassword = "TestAdmin#1234";
    public const string JwtKey = "integration-test-jwt-signing-key-at-least-32-bytes";
    public const string AesKeyBase64 = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=";
    public const string RazorpayKeyId = "rzp_test_IntegrationOnly";
    public const string RazorpayKeySecret = "integration-only-key-secret";
    public const string WebhookSecret = "integration-only-webhook-secret";

    private readonly Dictionary<string, string?> _previousEnv = new();
    private string _databaseName = "";
    private string _connectionString = "";

    public FakeRazorpayServer Razorpay { get; } = new();
    public CapturingEmailSender Emails { get; } = new();
    public TestApiFactory Factory { get; private set; } = null!;
    public HttpClient Client { get; private set; } = null!;

    public async Task StartAsync()
    {
        await Razorpay.StartAsync();

        _databaseName = $"VannuApiTests_{Guid.NewGuid():N}";
        _connectionString =
            $@"Server=.\SQLEXPRESS;Database={_databaseName};Trusted_Connection=True;" +
            "TrustServerCertificate=True;Encrypt=True;";

        SetEnv("ConnectionStrings__Default", _connectionString);
        SetEnv("Jwt__Key", JwtKey);
        SetEnv("Crypto__AesKey", AesKeyBase64);
        SetEnv("Razorpay__KeyId", RazorpayKeyId);
        SetEnv("Razorpay__KeySecret", RazorpayKeySecret);
        SetEnv("Razorpay__WebhookSecret", WebhookSecret);
        SetEnv("Razorpay__ApiBaseUrl", Razorpay.BaseUrl);
        SetEnv("Razorpay__OrderExpiryMinutes", "30");
        SetEnv("Razorpay__ExpirySweepSeconds", "10");
        SetEnv("Razorpay__RefundReconcileSeconds", "3600");
        SetEnv("Seed__AdminEmail", AdminEmail);
        SetEnv("Seed__AdminPassword", AdminPassword);
        SetEnv("Seed__AdminName", "Integration Admin");
        SetEnv("Seed__AdminPhone", "9876543210");
        SetEnv("Seed__DemoCustomers", "false");
        SetEnv("Database__AutoMigrate", "true");
        SetEnv("Swagger__Enabled", "false");
        SetEnv("ASPNETCORE_ENVIRONMENT", "Development");
        SetEnv("DOTNET_ENVIRONMENT", "Development");

        Factory = new TestApiFactory(Emails);
        Client = Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });
    }

    public async ValueTask DisposeAsync()
    {
        Client?.Dispose();
        Factory?.Dispose();
        await Razorpay.DisposeAsync();

        if (!string.IsNullOrEmpty(_connectionString))
        {
            SqlConnection.ClearAllPools();
            try
            {
                var master = new SqlConnectionStringBuilder(_connectionString)
                {
                    InitialCatalog = "master"
                }.ConnectionString;

                await using var conn = new SqlConnection(master);
                await conn.OpenAsync();
                await using var cmd = conn.CreateCommand();
                cmd.CommandText = """
                    DECLARE @sql nvarchar(max);
                    IF DB_ID(@db) IS NOT NULL
                    BEGIN
                        SET @sql = N'ALTER DATABASE ' + QUOTENAME(@db) +
                                   N' SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ' + QUOTENAME(@db);
                        EXEC(@sql);
                    END
                    """;
                cmd.Parameters.AddWithValue("@db", _databaseName);
                await cmd.ExecuteNonQueryAsync();
            }
            catch
            {
                // The throwaway database name is unique; a failed cleanup must
                // not hide the test result. It can be dropped manually later.
            }
        }

        foreach (var (key, value) in _previousEnv)
            Environment.SetEnvironmentVariable(key, value);
    }

    private void SetEnv(string key, string value)
    {
        if (!_previousEnv.ContainsKey(key))
            _previousEnv[key] = Environment.GetEnvironmentVariable(key);
        Environment.SetEnvironmentVariable(key, value);
    }
}
