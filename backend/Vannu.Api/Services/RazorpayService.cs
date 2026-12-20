using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Vannu.Api.Services;

public sealed record RazorpayOrderResult(
    string Id,
    long Amount,
    string Currency,
    string Status);

public sealed record RazorpayPaymentResult(
    string Id,
    string? OrderId,
    long Amount,
    string Currency,
    string Status,
    string? Method,
    bool Captured,
    string? ErrorCode,
    string? ErrorDescription,
    long AmountRefunded = 0);

public sealed record RazorpayRefundResult(
    string Id,
    string? PaymentId,
    long Amount,
    string Status);

/// <summary>
/// Server-side Razorpay integration. The browser only ever receives the public
/// Key ID; the Key Secret, API calls, signature checks and webhook verification
/// stay on the server.
/// </summary>
public sealed class RazorpayService
{
    private const string DefaultApiBase = "https://api.razorpay.com/v1/";

    private readonly IHttpClientFactory _http;
    private readonly IConfiguration _cfg;
    private readonly ILogger<RazorpayService> _log;

    public RazorpayService(IHttpClientFactory http, IConfiguration cfg, ILogger<RazorpayService> log)
    {
        _http = http;
        _cfg = cfg;
        _log = log;
    }

    private string KeyId => (_cfg["Razorpay:KeyId"] ?? "").Trim();
    private string KeySecret => (_cfg["Razorpay:KeySecret"] ?? "").Trim();
    private string WebhookSecret => (_cfg["Razorpay:WebhookSecret"] ?? "").Trim();

    /// <summary>Only a real test/live key pair is usable. The placeholder values
    /// shipped in appsettings must never reach Razorpay as if they were credentials.</summary>
    public bool IsConfigured =>
        (KeyId.StartsWith("rzp_test_", StringComparison.Ordinal) ||
         KeyId.StartsWith("rzp_live_", StringComparison.Ordinal)) &&
        KeySecret.Length >= 8 &&
        !KeySecret.StartsWith("your-", StringComparison.OrdinalIgnoreCase);

    public bool IsWebhookConfigured => WebhookSecret.Length >= 8;

    /// <summary>The Key ID is public and safe to hand to checkout.js. Null when online payments are disabled.</summary>
    public string? PublicKeyId => IsConfigured ? KeyId : null;

    /// <summary>Creates a Razorpay order. The amount is sent in paise and the receipt
    /// is our unique order reference, so gateway records can be reconciled with ours.</summary>
    public async Task<RazorpayOrderResult?> CreateOrderAsync(
        decimal amountInRupees,
        string receipt,
        string orderRef,
        CancellationToken ct = default)
    {
        if (!IsConfigured)
        {
            _log.LogWarning("Razorpay order skipped — API keys are not configured.");
            return null;
        }

        var amount = ToPaise(amountInRupees);
        if (amount < 100)
        {
            _log.LogWarning("Razorpay order skipped — amount {Amount} paise is below the ₹1 minimum.", amount);
            return null;
        }

        if (string.IsNullOrWhiteSpace(receipt)) receipt = orderRef;
        if (receipt.Length > 40) receipt = receipt[..40];

        var body = new
        {
            amount,
            currency = "INR",
            receipt,
            notes = new Dictionary<string, string>
            {
                ["order_ref"] = orderRef,
                ["source"] = "vannu-storefront"
            }
        };

        using var content = new StringContent(
            JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

        try
        {
            var client = CreateClient();
            using var resp = await client.PostAsync("orders", content, ct);
            var json = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
            {
                _log.LogWarning("Razorpay order rejected ({Status}): {Body}",
                    (int)resp.StatusCode, Snippet(json));
                return null;
            }

            var order = ParseOrder(json);
            if (order is null)
                _log.LogWarning("Razorpay order response did not contain an id: {Body}", Snippet(json));

            return order;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            _log.LogWarning("Razorpay order timed out.");
            return null;
        }
        catch (HttpRequestException ex)
        {
            _log.LogWarning(ex, "Razorpay gateway unreachable — online payment unavailable.");
            return null;
        }
    }

    /// <summary>Fetches the authoritative payment record. Used to confirm the amount,
    /// currency and capture state before an order is marked paid.</summary>
    public async Task<RazorpayPaymentResult?> FetchPaymentAsync(
        string paymentId,
        CancellationToken ct = default)
    {
        if (!IsConfigured || !IsPaymentId(paymentId)) return null;

        try
        {
            var client = CreateClient();
            using var resp = await client.GetAsync($"payments/{Uri.EscapeDataString(paymentId)}", ct);
            var json = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
            {
                _log.LogWarning("Razorpay payment lookup failed ({Status}) for {PaymentId}: {Body}",
                    (int)resp.StatusCode, paymentId, Snippet(json));
                return null;
            }

            return ParsePayment(json);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            _log.LogWarning("Razorpay payment lookup timed out for {PaymentId}.", paymentId);
            return null;
        }
        catch (HttpRequestException ex)
        {
            _log.LogWarning(ex, "Razorpay payment lookup unreachable for {PaymentId}.", paymentId);
            return null;
        }
    }

    /// <summary>Captures an authorized payment. Accounts with auto-capture enabled
    /// will normally never need this, but it keeps manual-capture accounts working.</summary>
    public async Task<RazorpayPaymentResult?> CapturePaymentAsync(
        string paymentId,
        long amountPaise,
        string currency,
        CancellationToken ct = default)
    {
        if (!IsConfigured || !IsPaymentId(paymentId) || amountPaise <= 0) return null;

        var body = new { amount = amountPaise, currency };
        using var content = new StringContent(
            JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

        try
        {
            var client = CreateClient();
            using var resp = await client.PostAsync(
                $"payments/{Uri.EscapeDataString(paymentId)}/capture", content, ct);
            var json = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
            {
                _log.LogWarning("Razorpay capture failed ({Status}) for {PaymentId}: {Body}",
                    (int)resp.StatusCode, paymentId, Snippet(json));
                return null;
            }

            return ParsePayment(json);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            _log.LogWarning("Razorpay capture timed out for {PaymentId}.", paymentId);
            return null;
        }
        catch (HttpRequestException ex)
        {
            _log.LogWarning(ex, "Razorpay capture unreachable for {PaymentId}.", paymentId);
            return null;
        }
    }

    /// <summary>Refunds a captured payment (full or partial, in paise). Razorpay may
    /// accept the refund as "pending"; the refund.processed webhook finalises it.</summary>
    public async Task<RazorpayRefundResult?> RefundPaymentAsync(
        string paymentId,
        long amountPaise,
        string? reason = null,
        CancellationToken ct = default)
    {
        if (!IsConfigured || !IsPaymentId(paymentId) || amountPaise <= 0) return null;

        var body = new
        {
            amount = amountPaise,
            notes = new Dictionary<string, string>
            {
                ["reason"] = string.IsNullOrWhiteSpace(reason) ? "Refund" : reason
            }
        };

        using var content = new StringContent(
            JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

        try
        {
            var client = CreateClient();
            using var resp = await client.PostAsync(
                $"payments/{Uri.EscapeDataString(paymentId)}/refund", content, ct);
            var json = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
            {
                _log.LogWarning("Razorpay refund failed ({Status}) for {PaymentId}: {Body}",
                    (int)resp.StatusCode, paymentId, Snippet(json));
                return null;
            }

            return ParseRefund(json);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            _log.LogWarning("Razorpay refund timed out for {PaymentId}.", paymentId);
            return null;
        }
        catch (HttpRequestException ex)
        {
            _log.LogWarning(ex, "Razorpay refund unreachable for {PaymentId}.", paymentId);
            return null;
        }
    }

    /// <summary>Lists all refunds for a payment. Used to reconcile a refund that
    /// was left pending after a gateway timeout or a 4xx response: the list is the
    /// authoritative record of which refunds actually reached Razorpay.</summary>
    public async Task<List<RazorpayRefundResult>?> FetchRefundsAsync(
        string paymentId,
        CancellationToken ct = default)
    {
        if (!IsConfigured || !IsPaymentId(paymentId)) return null;

        try
        {
            var client = CreateClient();
            using var resp = await client.GetAsync(
                $"payments/{Uri.EscapeDataString(paymentId)}/refunds?count=100", ct);
            var json = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
            {
                _log.LogWarning("Razorpay refund lookup failed ({Status}) for {PaymentId}: {Body}",
                    (int)resp.StatusCode, paymentId, Snippet(json));
                return null;
            }

            var parsed = ParseRefundList(json);
            if (parsed is null)
                _log.LogWarning("Razorpay refund lookup returned an unexpected payload for {PaymentId}.", paymentId);
            return parsed;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            _log.LogWarning("Razorpay refund lookup timed out for {PaymentId}.", paymentId);
            return null;
        }
        catch (HttpRequestException ex)
        {
            _log.LogWarning(ex, "Razorpay refund lookup unreachable for {PaymentId}.", paymentId);
            return null;
        }
    }

    /// <summary>checkout.js callback: HMAC-SHA256(order_id + "|" + payment_id, KeySecret).</summary>
    public bool VerifyCheckoutSignature(string orderId, string paymentId, string signature) =>
        IsConfigured &&
        !string.IsNullOrWhiteSpace(orderId) &&
        !string.IsNullOrWhiteSpace(paymentId) &&
        !string.IsNullOrWhiteSpace(signature) &&
        VerifyHmac($"{orderId}|{paymentId}", KeySecret, signature);

    /// <summary>Razorpay webhook: HMAC-SHA256(raw request body, WebhookSecret).</summary>
    public bool VerifyWebhookSignature(string rawBody, string signature) =>
        IsWebhookConfigured &&
        !string.IsNullOrWhiteSpace(rawBody) &&
        !string.IsNullOrWhiteSpace(signature) &&
        VerifyHmac(rawBody, WebhookSecret, signature);

    public static long ToPaise(decimal amountInRupees) =>
        decimal.ToInt64(decimal.Round(amountInRupees * 100m, 0, MidpointRounding.AwayFromZero));

    public static string NormalizeMethod(string? providerMethod) =>
        providerMethod?.Trim().ToLowerInvariant() switch
        {
            "upi" => "UPI",
            "card" => "Card",
            "netbanking" => "NetBanking",
            "wallet" => "Wallet",
            "emi" => "EMI",
            "paylater" => "PayLater",
            _ => "Online"
        };

    private HttpClient CreateClient()
    {
        var client = _http.CreateClient("razorpay");
        if (client.BaseAddress is null)
        {
            var baseUrl = _cfg["Razorpay:ApiBaseUrl"];
            if (string.IsNullOrWhiteSpace(baseUrl)) baseUrl = DefaultApiBase;
            if (!baseUrl.EndsWith('/')) baseUrl += "/";
            client.BaseAddress = new Uri(baseUrl);
        }

        var token = Convert.ToBase64String(
            Encoding.UTF8.GetBytes($"{KeyId}:{KeySecret}"));
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Basic", token);
        return client;
    }

    private static bool VerifyHmac(string payload, string secret, string signature)
    {
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
        var expected = Convert.ToHexString(
            hmac.ComputeHash(Encoding.UTF8.GetBytes(payload))).ToLowerInvariant();
        var actual = signature.Trim().ToLowerInvariant();

        var a = Encoding.ASCII.GetBytes(expected);
        var b = Encoding.ASCII.GetBytes(actual);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }

    private static bool IsPaymentId(string paymentId) =>
        paymentId.StartsWith("pay_", StringComparison.Ordinal) && paymentId.Length > 8;

    private static RazorpayOrderResult? ParseOrder(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var id = GetString(root, "id");
            if (string.IsNullOrWhiteSpace(id)) return null;

            return new RazorpayOrderResult(
                id,
                GetLong(root, "amount") ?? 0,
                GetString(root, "currency") ?? "INR",
                GetString(root, "status") ?? "created");
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static RazorpayRefundResult? ParseRefund(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            return ParseRefundElement(doc.RootElement);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static List<RazorpayRefundResult>? ParseRefundList(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var list = new List<RazorpayRefundResult>();

            if (root.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in root.EnumerateArray())
                {
                    var refund = ParseRefundElement(item);
                    if (refund is not null) list.Add(refund);
                }
                return list;
            }

            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("items", out var items) ||
                items.ValueKind != JsonValueKind.Array)
                return null;

            foreach (var item in items.EnumerateArray())
            {
                var refund = ParseRefundElement(item);
                if (refund is not null) list.Add(refund);
            }
            return list;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static RazorpayRefundResult? ParseRefundElement(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) return null;
        var id = GetString(root, "id");
        if (string.IsNullOrWhiteSpace(id)) return null;

        return new RazorpayRefundResult(
            id,
            GetString(root, "payment_id"),
            GetLong(root, "amount") ?? 0,
            GetString(root, "status") ?? "pending");
    }

    private static RazorpayPaymentResult? ParsePayment(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var id = GetString(root, "id");
            if (string.IsNullOrWhiteSpace(id)) return null;

            return new RazorpayPaymentResult(
                id,
                GetString(root, "order_id"),
                GetLong(root, "amount") ?? 0,
                GetString(root, "currency") ?? "INR",
                GetString(root, "status") ?? "created",
                GetString(root, "method"),
                GetBool(root, "captured"),
                GetString(root, "error_code"),
                GetString(root, "error_description"),
                GetLong(root, "amount_refunded") ?? 0);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? GetString(JsonElement el, string name) =>
        el.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.String
            ? p.GetString()
            : null;

    private static long? GetLong(JsonElement el, string name) =>
        el.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetInt64(out var value)
            ? value
            : null;

    private static bool GetBool(JsonElement el, string name) =>
        el.TryGetProperty(name, out var p) &&
        p.ValueKind is JsonValueKind.True or JsonValueKind.False &&
        p.GetBoolean();

    private static string Snippet(string value) =>
        value.Length <= 1200 ? value : value[..1200];
}
