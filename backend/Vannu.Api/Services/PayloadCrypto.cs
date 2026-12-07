using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Vannu.Api.Services;

/// <summary>Envelope = { "iv": base64(12B nonce), "data": base64(ciphertext + 16B tag) } — AES-256-GCM,
/// wire-compatible with the WebCrypto AES-GCM used by the SPA helper.</summary>
public interface IPayloadCryptoService
{
    (string Iv, string Data) Encrypt(string plaintext);
    string Decrypt(string iv, string data);
}

public sealed class AesGcmPayloadCryptoService : IPayloadCryptoService
{
    private const int NonceSize = 12, TagSize = 16;
    private readonly byte[] _key;

    public AesGcmPayloadCryptoService(IConfiguration config)
    {
        _key = Convert.FromBase64String(config["Crypto:AesKey"]!);
        if (_key.Length != 32)
            throw new InvalidOperationException("Crypto:AesKey must be 32 bytes (base64).");
    }

    public (string Iv, string Data) Encrypt(string plaintext)
    {
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var plain = Encoding.UTF8.GetBytes(plaintext);
        var cipher = new byte[plain.Length];
        var tag = new byte[TagSize];

        using var aes = new AesGcm(_key, TagSize);
        aes.Encrypt(nonce, plain, cipher, tag);

        var data = new byte[cipher.Length + TagSize];
        Buffer.BlockCopy(cipher, 0, data, 0, cipher.Length);
        Buffer.BlockCopy(tag, 0, data, cipher.Length, TagSize);

        return (Convert.ToBase64String(nonce), Convert.ToBase64String(data));
    }

    public string Decrypt(string iv, string data)
    {
        var nonce = Convert.FromBase64String(iv);
        var bytes = Convert.FromBase64String(data);
        if (bytes.Length < TagSize) throw new CryptographicException("Ciphertext too short.");

        var cipher = new byte[bytes.Length - TagSize];
        var tag = new byte[TagSize];
        Buffer.BlockCopy(bytes, 0, cipher, 0, cipher.Length);
        Buffer.BlockCopy(bytes, cipher.Length, tag, 0, TagSize);

        var plain = new byte[cipher.Length];
        using var aes = new AesGcm(_key, TagSize);
        aes.Decrypt(nonce, cipher, tag, plain, null);
        return Encoding.UTF8.GetString(plain);
    }
}

/// <summary>
/// Decrypts requests sent as "application/vnd.vannu.envelope+json" (plain JSON also accepted so
/// Swagger "Try it out" works), and re-encrypts responses for those requests as the same envelope.
/// Replaces the decrypted inner "body" onto the request so controllers see normal DTOs.
/// </summary>
public sealed class PayloadCryptoMiddleware
{
    public const string EnvelopeType = "application/vnd.vannu.envelope+json";
    private static readonly TimeSpan MaxAge = TimeSpan.FromMinutes(5); // basic anti-replay

    private readonly RequestDelegate _next;
    private readonly ILogger<PayloadCryptoMiddleware> _logger;

    public PayloadCryptoMiddleware(RequestDelegate next, ILogger<PayloadCryptoMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext ctx, IPayloadCryptoService crypto)
    {
        var wrapped = false;

        if (IsEnvelope(ctx.Request.ContentType))
        {
            ctx.Request.EnableBuffering();
            using var reader = new StreamReader(ctx.Request.Body, leaveOpen: true);
            var raw = await reader.ReadToEndAsync();
            ctx.Request.Body.Position = 0;

            try
            {
                using var env = JsonDocument.Parse(raw);
                var iv = env.RootElement.GetProperty("iv").GetString()!;
                var data = env.RootElement.GetProperty("data").GetString()!;
                var plain = crypto.Decrypt(iv, data);

                using var doc = JsonDocument.Parse(plain);
                var root = doc.RootElement;

                if (root.ValueKind != JsonValueKind.Object ||
                    !root.TryGetProperty("ts", out var ts) ||
                    DateTimeOffset.Now - DateTimeOffset.FromUnixTimeMilliseconds(ts.GetInt64()) > MaxAge)
                    throw new CryptographicException("Stale or malformed payload.");

                // Controller model binding sees only the inner body.
                var innerJson = root.TryGetProperty("body", out var bodyEl)
                    ? bodyEl.GetRawText()
                    : "null";

                var stream = new MemoryStream(Encoding.UTF8.GetBytes(innerJson));
                ctx.Request.Body = stream;
                ctx.Request.ContentType = "application/json";
                ctx.Request.ContentLength = stream.Length;
                wrapped = true;
            }
            catch (Exception ex) when (ex is JsonException or KeyNotFoundException or CryptographicException)
            {
                _logger.LogWarning(ex, "Rejected bad encrypted payload from {ip}", ctx.Connection.RemoteIpAddress);
                ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
                await ctx.Response.WriteAsJsonAsync(new { message = "Invalid encrypted payload." });
                return;
            }
        }

        if (!wrapped)
        {
            await _next(ctx);
            return;
        }

        // Encrypt the JSON response for this request back into an envelope.
        var original = ctx.Response.Body;
        await using var buffer = new MemoryStream();
        ctx.Response.Body = buffer;

        try
        {
            await _next(ctx);
        }
        finally
        {
            ctx.Response.Body = original;
        }

        if (buffer.Length > 0 && (ctx.Response.ContentType ?? "").StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
        {
            buffer.Position = 0;
            var plain = await new StreamReader(buffer).ReadToEndAsync();

            using var doc = JsonDocument.Parse(plain);
            var wrappedPlain = JsonSerializer.Serialize(new { ts = DateTimeOffset.Now.ToUnixTimeMilliseconds(), body = doc.RootElement.Clone() });
            var (iv, data) = crypto.Encrypt(wrappedPlain);

            ctx.Response.ContentType = EnvelopeType;
            await ctx.Response.WriteAsync(JsonSerializer.Serialize(new { v = 1, iv, data }));
        }
        else
        {
            buffer.Position = 0;
            await buffer.CopyToAsync(original);
        }
    }

    private static bool IsEnvelope(string? contentType) =>
        contentType != null &&
        contentType.StartsWith(EnvelopeType, StringComparison.OrdinalIgnoreCase);
}
