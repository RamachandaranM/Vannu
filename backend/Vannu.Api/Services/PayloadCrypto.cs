using System.Collections.Concurrent;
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
        if (nonce.Length != NonceSize)
            throw new CryptographicException("Invalid nonce length.");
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
    private const long MaxAgeMs = 5 * 60 * 1000;
    private const long FutureSkewMs = 30_000;
    private const int MaxEnvelopeChars = 2 * 1024 * 1024;
    private const int MaxPlainChars = 1_500_000;

    private readonly RequestDelegate _next;
    private readonly ILogger<PayloadCryptoMiddleware> _logger;

    // A request envelope is single-use: its random nonce is remembered for the
    // timestamp validity window. This blocks replaying a captured encrypted login,
    // order or verification request even though the client-side AES key is public.
    // (In-memory per process; a multi-instance deployment should use a shared store.)
    private readonly ConcurrentDictionary<string, long> _seenNonces = new(StringComparer.Ordinal);
    private long _nextCleanupAtMs;

    public PayloadCryptoMiddleware(RequestDelegate next, ILogger<PayloadCryptoMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    private void RememberNonceOrReject(string nonce, long expiresAtMs, long nowMs)
    {
        if (nowMs - Interlocked.Read(ref _nextCleanupAtMs) > 60_000)
        {
            Interlocked.Exchange(ref _nextCleanupAtMs, nowMs);
            foreach (var pair in _seenNonces)
            {
                if (pair.Value < nowMs)
                    _seenNonces.TryRemove(pair.Key, out _);
            }
        }

        if (!_seenNonces.TryAdd(nonce, expiresAtMs))
            throw new CryptographicException("Replayed encrypted payload.");

        // The encryption key ships in the SPA bundle, so cap the in-memory replay
        // table against a flood of unique nonces on unauthenticated endpoints.
        if (_seenNonces.Count > 100_000)
        {
            foreach (var pair in _seenNonces)
            {
                if (pair.Value < nowMs)
                    _seenNonces.TryRemove(pair.Key, out _);
            }
            if (_seenNonces.Count > 100_000)
            {
                _seenNonces.TryRemove(nonce, out _);
                throw new CryptographicException("Encrypted payload replay table is full.");
            }
        }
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
                if (raw.Length is 0 or > MaxEnvelopeChars)
                    throw new CryptographicException("Encrypted payload too large.");

                using var env = JsonDocument.Parse(raw);
                if (env.RootElement.ValueKind != JsonValueKind.Object)
                    throw new CryptographicException("Malformed envelope.");
                var iv = env.RootElement.GetProperty("iv").GetString();
                var data = env.RootElement.GetProperty("data").GetString();
                if (string.IsNullOrWhiteSpace(iv) || string.IsNullOrWhiteSpace(data))
                    throw new CryptographicException("Malformed envelope.");

                var plain = crypto.Decrypt(iv, data);
                if (plain.Length > MaxPlainChars)
                    throw new CryptographicException("Decrypted payload too large.");

                using var doc = JsonDocument.Parse(plain);
                var root = doc.RootElement;
                if (root.ValueKind != JsonValueKind.Object ||
                    !root.TryGetProperty("ts", out var tsEl) ||
                    tsEl.ValueKind != JsonValueKind.Number ||
                    !tsEl.TryGetInt64(out var tsMs) ||
                    tsMs <= 0)
                    throw new CryptographicException("Stale or malformed payload.");

                var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var age = nowMs - tsMs;
                if (age > MaxAgeMs || age < -FutureSkewMs)
                    throw new CryptographicException("Stale or future-dated payload.");

                if (!root.TryGetProperty("nonce", out var nonceEl) ||
                    nonceEl.ValueKind != JsonValueKind.String)
                    throw new CryptographicException("Encrypted payload is missing its replay nonce.");
                var nonce = (nonceEl.GetString() ?? "").Trim();
                if (nonce.Length is < 16 or > 128)
                    throw new CryptographicException("Encrypted payload nonce is malformed.");

                RememberNonceOrReject(nonce, tsMs + MaxAgeMs + FutureSkewMs + 5_000, nowMs);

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
            catch (Exception ex) when (ex is JsonException or KeyNotFoundException or CryptographicException
                or InvalidOperationException or FormatException or ArgumentException)
            {
                _logger.LogWarning(ex, "Rejected bad encrypted payload from {ip}", ctx.Connection.RemoteIpAddress);
                ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
                await ctx.Response.WriteAsJsonAsync(new { message = "Invalid or expired encrypted request. Please refresh and try again." });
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
            var wrappedPlain = JsonSerializer.Serialize(new
            {
                ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                nonce = Guid.NewGuid().ToString("N"),
                body = doc.RootElement.Clone()
            });
            var (iv, data) = crypto.Encrypt(wrappedPlain);

            ctx.Response.ContentLength = null;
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
