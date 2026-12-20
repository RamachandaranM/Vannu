using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Vannu.Api.Tests;

/// <summary>
/// In-process stand-in for the Razorpay REST API. Integration tests point
/// Razorpay:ApiBaseUrl at this server so the real RazorpayService HTTP/auth/JSON
/// code runs without touching Razorpay or real credentials.
/// </summary>
public sealed class FakeRazorpayServer : IAsyncDisposable
{
    public sealed class FakePayment
    {
        public required string Id { get; init; }
        public required string OrderId { get; init; }
        public long Amount { get; set; }
        public string Currency { get; set; } = "INR";
        public string Status { get; set; } = "captured";
        public string? Method { get; set; } = "upi";
        public bool Captured { get; set; } = true;
        public long AmountRefunded { get; set; }
        public string? ErrorDescription { get; set; }
        public List<FakeRefund> Refunds { get; } = [];
    }

    public sealed class FakeRefund
    {
        public required string Id { get; init; }
        public required string PaymentId { get; init; }
        public long Amount { get; init; }
        public string Status { get; init; } = "processed";
    }

    private readonly object _gate = new();
    private readonly Dictionary<string, FakePayment> _payments = new(StringComparer.Ordinal);
    private readonly Dictionary<string, long> _orders = new(StringComparer.Ordinal);
    private WebApplication? _app;

    private int _orderSeq;
    private int _refundSeq;
    private int _refundPostCalls;
    private int _captureCalls;
    private int _refundHttpStatus = 200;
    private string _refundMode = "processed";
    private int _refundListHttpStatus = 200;

    public string BaseUrl { get; private set; } = "";
    public int RefundPostCalls { get { lock (_gate) return _refundPostCalls; } }
    public int CaptureCalls { get { lock (_gate) return _captureCalls; } }

    public void SetRefundBehavior(int httpStatus = 200, string mode = "processed", int listHttpStatus = 200)
    {
        lock (_gate)
        {
            _refundHttpStatus = httpStatus;
            _refundMode = mode;
            _refundListHttpStatus = listHttpStatus;
        }
    }

    public long OrderAmount(string orderId)
    {
        lock (_gate) return _orders[orderId];
    }

    public FakePayment AddPayment(
        string paymentId,
        string razorpayOrderId,
        long amountPaise,
        bool captured = true,
        string status = "captured",
        string method = "upi",
        long amountRefunded = 0)
    {
        lock (_gate)
        {
            var payment = new FakePayment
            {
                Id = paymentId,
                OrderId = razorpayOrderId,
                Amount = amountPaise,
                Currency = "INR",
                Status = status,
                Method = method,
                Captured = captured,
                AmountRefunded = amountRefunded
            };
            _payments[paymentId] = payment;
            return payment;
        }
    }

    public FakeRefund AddRefund(string paymentId, long amountPaise, string status)
    {
        lock (_gate)
        {
            var payment = _payments[paymentId];
            var refund = new FakeRefund
            {
                Id = $"rfnd_fake_{++_refundSeq}",
                PaymentId = paymentId,
                Amount = amountPaise,
                Status = status
            };
            payment.Refunds.Add(refund);
            if (status == "processed")
                payment.AmountRefunded += amountPaise;
            return refund;
        }
    }

    public async Task StartAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o => o.Listen(IPAddress.Loopback, 0));

        var app = builder.Build();

        app.MapPost("/v1/orders", async (HttpContext ctx) =>
        {
            using var doc = await JsonDocument.ParseAsync(ctx.Request.Body);
            var root = doc.RootElement;
            var amount = root.TryGetProperty("amount", out var a) ? a.GetInt64() : 0;
            var currency = root.TryGetProperty("currency", out var c) ? c.GetString() ?? "INR" : "INR";

            string id;
            lock (_gate)
            {
                id = $"order_fake_{++_orderSeq}";
                _orders[id] = amount;
            }

            return Results.Json(new { id, amount, currency, status = "created" });
        });

        app.MapGet("/v1/payments/{id}", (string id) =>
        {
            Dictionary<string, object?>? body;
            lock (_gate)
            {
                if (!_payments.TryGetValue(id, out var payment))
                    return Results.Json(new { error = new { description = "Payment not found" } }, statusCode: 404);
                body = PaymentJson(payment);
            }
            return Results.Json(body);
        });

        app.MapPost("/v1/payments/{id}/capture", async (string id, HttpContext ctx) =>
        {
            long? requestedAmount = null;
            using (var doc = await JsonDocument.ParseAsync(ctx.Request.Body))
            {
                if (doc.RootElement.TryGetProperty("amount", out var a) && a.TryGetInt64(out var amount))
                    requestedAmount = amount;
            }

            Dictionary<string, object?>? body;
            lock (_gate)
            {
                _captureCalls++;
                if (!_payments.TryGetValue(id, out var payment))
                    return Results.Json(new { error = new { description = "Payment not found" } }, statusCode: 404);

                if (payment.Status is "authorized" or "created")
                {
                    if (requestedAmount is > 0) payment.Amount = requestedAmount.Value;
                    payment.Status = "captured";
                    payment.Captured = true;
                }
                body = PaymentJson(payment);
            }
            return Results.Json(body);
        });

        app.MapPost("/v1/payments/{id}/refund", async (string id, HttpContext ctx) =>
        {
            long amount = 0;
            using (var doc = await JsonDocument.ParseAsync(ctx.Request.Body))
            {
                if (doc.RootElement.TryGetProperty("amount", out var a)) amount = a.GetInt64();
            }

            lock (_gate)
            {
                _refundPostCalls++;
                if (_refundHttpStatus != 200)
                    return Results.Json(
                        new { error = new { code = "SERVER_ERROR", description = "Simulated gateway failure" } },
                        statusCode: _refundHttpStatus);

                if (!_payments.TryGetValue(id, out var payment))
                    return Results.Json(new { error = new { description = "Payment not found" } }, statusCode: 404);

                var status = _refundMode switch
                {
                    "pending" => "pending",
                    "created" => "created",
                    "failed" => "failed",
                    _ => "processed"
                };
                var refund = new FakeRefund
                {
                    Id = $"rfnd_fake_{++_refundSeq}",
                    PaymentId = id,
                    Amount = amount,
                    Status = status
                };
                payment.Refunds.Add(refund);
                if (status == "processed")
                    payment.AmountRefunded += amount;

                return Results.Json(RefundJson(refund));
            }
        });

        app.MapGet("/v1/payments/{id}/refunds", (string id) =>
        {
            lock (_gate)
            {
                if (_refundListHttpStatus != 200)
                    return Results.Json(
                        new { error = new { code = "SERVER_ERROR", description = "Simulated refund list failure" } },
                        statusCode: _refundListHttpStatus);

                if (!_payments.TryGetValue(id, out var payment))
                    return Results.Json(new { error = new { description = "Payment not found" } }, statusCode: 404);

                var items = payment.Refunds.Select(RefundJson).ToList();
                return Results.Json(new { entity = "collection", count = items.Count, items });
            }
        });

        await app.StartAsync();
        var addresses = app.Services.GetRequiredService<IServer>()
            .Features.Get<IServerAddressesFeature>()!.Addresses;
        BaseUrl = addresses.First().TrimEnd('/') + "/v1/";
        _app = app;
    }

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
        {
            await _app.StopAsync();
            await _app.DisposeAsync();
            _app = null;
        }
    }

    private static Dictionary<string, object?> PaymentJson(FakePayment p) => new()
    {
        ["id"] = p.Id,
        ["entity"] = "payment",
        ["order_id"] = p.OrderId,
        ["amount"] = p.Amount,
        ["currency"] = p.Currency,
        ["status"] = p.Status,
        ["method"] = p.Method,
        ["captured"] = p.Captured,
        ["amount_refunded"] = p.AmountRefunded,
        ["error_description"] = p.ErrorDescription
    };

    private static Dictionary<string, object?> RefundJson(FakeRefund r) => new()
    {
        ["id"] = r.Id,
        ["entity"] = "refund",
        ["payment_id"] = r.PaymentId,
        ["amount"] = r.Amount,
        ["status"] = r.Status
    };
}
