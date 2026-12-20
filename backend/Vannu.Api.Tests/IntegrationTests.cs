using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Vannu.Api.Data;

namespace Vannu.Api.Tests;

/// <summary>
/// End-to-end API tests against a throwaway local SQL Server database. They
/// exercise the real middleware, EF migrations, SQL row locks, JWT validation,
/// webhook signatures and Razorpay HTTP client. Nothing here connects to the
/// production database, MonsterASP, Vercel or Razorpay.
/// </summary>
public sealed class IntegrationTests : IAsyncLifetime
{
    private const string ProductSlug = "sugarcane";
    private const string CustomerPassword = "TestPass#123";
    private const string NewPassword = "NewPass#456";

    private readonly ApiTestHost _host = new();
    private FakeRazorpayServer Rzp => _host.Razorpay;

    public Task InitializeAsync() => _host.StartAsync();
    public Task DisposeAsync() => _host.DisposeAsync().AsTask();

    // ------------------------------------------------------------------ envelopes

    [Fact]
    public async Task EncryptedEnvelope_IsSingleUse_AndRejectsStalePayloads()
    {
        var email = UniqueEmail("envelope");
        var body = new { email };
        var envelope = EncryptEnvelope(body, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Guid.NewGuid().ToString("N"));

        var first = await SendEnvelopeAsync(envelope);
        await AssertStatus(first, HttpStatusCode.OK);
        Assert.Equal("application/vnd.vannu.envelope+json", first.Content.Headers.ContentType?.MediaType);
        var firstEnvelope = await ReadJson(first);
        Assert.True(firstEnvelope.TryGetProperty("iv", out _));
        Assert.True(firstEnvelope.TryGetProperty("data", out _));
        var decryptedBody = DecryptEnvelopeBody(firstEnvelope, ApiTestHost.AesKeyBase64);
        Assert.True(decryptedBody.GetProperty("sent").GetBoolean());

        // Same ciphertext, iv and nonce -> replayed request must be rejected.
        var replay = await SendEnvelopeAsync(envelope);
        await AssertStatus(replay, HttpStatusCode.BadRequest);
        var replayBody = await ReadJson(replay);
        Assert.Contains("Invalid or expired", replayBody.GetProperty("message").GetString());

        // Fresh nonce but timestamp outside the five-minute window.
        var stale = EncryptEnvelope(body, DateTimeOffset.UtcNow.AddMinutes(-10).ToUnixTimeMilliseconds(),
            Guid.NewGuid().ToString("N"));
        var staleResponse = await SendEnvelopeAsync(stale);
        await AssertStatus(staleResponse, HttpStatusCode.BadRequest);
    }

    // ------------------------------------------------------------------ auth / OTP

    [Fact]
    public async Task Otp_IsPurposeBound_GenericOnFailure_AndLocksOutAfterFiveWrongGuesses()
    {
        var email = UniqueEmail("otp");
        const string oldPassword = CustomerPassword;

        var register = await SendJson(HttpMethod.Post, "/api/auth/register",
            new { name = "OTP User", email, password = oldPassword });
        await AssertStatus(register, HttpStatusCode.OK);
        var verifyCode = _host.Emails.LatestCode(email, "verification");

        // Move the first code past the 60-second resend window so a reset code can be issued.
        var userId = await WithDbAsync(db => db.Users.Where(u => u.Email == email).Select(u => u.Id).SingleAsync());
        await WithDbAsync(db => db.EmailOtps.Where(o => o.UserId == userId)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.CreatedAt, DateTime.UtcNow.AddMinutes(-2))));

        var forgot = await SendJson(HttpMethod.Post, "/api/auth/forgot-password", new { email });
        await AssertStatus(forgot, HttpStatusCode.OK);
        var resetCode = _host.Emails.LatestCode(email, "password reset");

        // A valid password-reset code must not satisfy email verification.
        var wrongPurpose = await SendJson(HttpMethod.Post, "/api/auth/verify-otp",
            new { email, code = resetCode });
        await AssertStatus(wrongPurpose, HttpStatusCode.BadRequest);
        var wrongPurposeBody = await ReadJson(wrongPurpose);

        // The same code does complete the password reset and proves inbox ownership.
        var reset = await SendJson(HttpMethod.Post, "/api/auth/reset-password",
            new { email, code = resetCode, newPassword = NewPassword });
        await AssertStatus(reset, HttpStatusCode.OK);
        Assert.True(await WithDbAsync(db => db.Users.Where(u => u.Id == userId).Select(u => u.IsEmailVerified).SingleAsync()));

        var oldLogin = await SendJson(HttpMethod.Post, "/api/auth/login", new { email, password = oldPassword });
        await AssertStatus(oldLogin, HttpStatusCode.Unauthorized);
        await LoginTokenAsync(email, NewPassword);

        // Unknown email and a known-but-invalid code must produce the same answer.
        var unknownVerify = await SendJson(HttpMethod.Post, "/api/auth/verify-otp",
            new { email = UniqueEmail("missing"), code = "123456" });
        await AssertStatus(unknownVerify, HttpStatusCode.BadRequest);
        var unknownVerifyMessage = (await ReadJson(unknownVerify)).GetProperty("message").GetString();

        var consumedVerify = await SendJson(HttpMethod.Post, "/api/auth/verify-otp",
            new { email, code = resetCode });
        await AssertStatus(consumedVerify, HttpStatusCode.BadRequest);
        var consumedVerifyMessage = (await ReadJson(consumedVerify)).GetProperty("message").GetString();

        Assert.Equal(unknownVerifyMessage, consumedVerifyMessage);
        Assert.Equal(unknownVerifyMessage, wrongPurposeBody.GetProperty("message").GetString());

        var unknownReset = await SendJson(HttpMethod.Post, "/api/auth/reset-password",
            new { email = UniqueEmail("missing"), code = "123456", newPassword = "OtherPass#789" });
        await AssertStatus(unknownReset, HttpStatusCode.BadRequest);
        var knownReset = await SendJson(HttpMethod.Post, "/api/auth/reset-password",
            new { email, code = resetCode, newPassword = "OtherPass#789" });
        await AssertStatus(knownReset, HttpStatusCode.BadRequest);
        Assert.Equal(
            (await ReadJson(unknownReset)).GetProperty("message").GetString(),
            (await ReadJson(knownReset)).GetProperty("message").GetString());

        // Five wrong guesses burn the code; the correct sixth guess cannot pass.
        var lockEmail = UniqueEmail("lockout");
        var lockRegister = await SendJson(HttpMethod.Post, "/api/auth/register",
            new { name = "Lockout User", email = lockEmail, password = oldPassword });
        await AssertStatus(lockRegister, HttpStatusCode.OK);
        var lockCode = _host.Emails.LatestCode(lockEmail, "verification");
        var wrongCode = lockCode == "000000" ? "000001" : "000000";

        for (var attempt = 0; attempt < 5; attempt++)
        {
            var bad = await SendJson(HttpMethod.Post, "/api/auth/verify-otp",
                new { email = lockEmail, code = wrongCode });
            await AssertStatus(bad, HttpStatusCode.BadRequest);
        }

        var afterLockout = await SendJson(HttpMethod.Post, "/api/auth/verify-otp",
            new { email = lockEmail, code = lockCode });
        await AssertStatus(afterLockout, HttpStatusCode.BadRequest);
        Assert.False(await WithDbAsync(db => db.Users.Where(u => u.Email == lockEmail).Select(u => u.IsEmailVerified).SingleAsync()));
    }

    [Fact]
    public async Task Logout_AndPasswordReset_RevokeOutstandingTokens()
    {
        var email = UniqueEmail("jwt");
        var token1 = await RegisterAndVerifyAsync(email, CustomerPassword);

        await AssertStatus(await SendJson(HttpMethod.Get, "/api/auth/me", token: token1), HttpStatusCode.OK);

        await AssertStatus(await SendJson(HttpMethod.Post, "/api/auth/logout", token: token1), HttpStatusCode.NoContent);
        await AssertStatus(await SendJson(HttpMethod.Get, "/api/auth/me", token: token1), HttpStatusCode.Unauthorized);

        var token2 = await LoginTokenAsync(email, CustomerPassword);
        await AssertStatus(await SendJson(HttpMethod.Get, "/api/auth/me", token: token2), HttpStatusCode.OK);

        var forgot = await SendJson(HttpMethod.Post, "/api/auth/forgot-password", new { email });
        await AssertStatus(forgot, HttpStatusCode.OK);
        var resetCode = _host.Emails.LatestCode(email, "password reset");
        var reset = await SendJson(HttpMethod.Post, "/api/auth/reset-password",
            new { email, code = resetCode, newPassword = NewPassword });
        await AssertStatus(reset, HttpStatusCode.OK);

        // Password stamp binding invalidates the token issued before the reset.
        await AssertStatus(await SendJson(HttpMethod.Get, "/api/auth/me", token: token2), HttpStatusCode.Unauthorized);
        await AssertStatus(await SendJson(HttpMethod.Post, "/api/auth/login",
            new { email, password = CustomerPassword }), HttpStatusCode.Unauthorized);

        var token3 = await LoginTokenAsync(email, NewPassword);
        await AssertStatus(await SendJson(HttpMethod.Get, "/api/auth/me", token: token3), HttpStatusCode.OK);
    }

    // ------------------------------------------------------------------ orders

    [Fact]
    public async Task OrderPlacement_IsIdempotent_AndCustomerCancelRestocksOnce()
    {
        var customer = await NewCustomerAsync("order");
        var stockBefore = await GetStockAsync(ProductSlug);
        var key = Guid.NewGuid().ToString("N");

        var first = await PlaceOrderAsync(customer.Token, customer.Email, ProductSlug, 2, key);
        var orderRef = first.GetProperty("ref").GetString()!;
        var total = first.GetProperty("total").GetDecimal();
        Assert.True(total > 0);
        Assert.Equal(stockBefore - 2, await GetStockAsync(ProductSlug));

        var second = await PlaceOrderAsync(customer.Token, customer.Email, ProductSlug, 2, key);
        Assert.Equal(orderRef, second.GetProperty("ref").GetString());
        Assert.Equal(stockBefore - 2, await GetStockAsync(ProductSlug));
        Assert.Equal(1, await WithDbAsync(db => db.Orders.CountAsync(o => o.CustomerEmail == customer.Email)));

        var cancel = await SendJson(HttpMethod.Post, $"/api/orders/{orderRef}/cancel", token: customer.Token);
        var cancelBody = await ExpectJson(cancel);
        Assert.Equal("Cancelled", cancelBody.GetProperty("status").GetString());
        Assert.True(cancelBody.GetProperty("restocked").GetBoolean());
        Assert.Equal("Failed", cancelBody.GetProperty("paymentStatus").GetString());
        Assert.Equal(stockBefore, await GetStockAsync(ProductSlug));

        var state = await GetOrderStateAsync(orderRef);
        Assert.Equal("Cancelled", state.Status);
        Assert.True(state.StockRestored);
        Assert.Equal("Failed", state.PaymentStatus);

        var cancelAgain = await SendJson(HttpMethod.Post, $"/api/orders/{orderRef}/cancel", token: customer.Token);
        await AssertStatus(cancelAgain, HttpStatusCode.BadRequest);
        Assert.Equal(stockBefore, await GetStockAsync(ProductSlug));
    }

    // ------------------------------------------------------------------ payments

    [Fact]
    public async Task CheckoutVerify_ConfirmationEmail_AndWebhookReplays_AreIdempotent()
    {
        var paid = await CreatePaidOrderAsync("verify", viaCheckoutVerify: true);
        var state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Processing", state.Status);
        Assert.Equal("Paid", state.PaymentStatus);
        Assert.Equal(paid.PaymentId, state.ProviderPaymentId);
        Assert.NotNull(state.ConfirmationEmailSentAt);
        Assert.Equal(1, _host.Emails.Count(paid.Email, "confirmed"));

        // Replay the exact checkout verification payload.
        var replay = await SendJson(HttpMethod.Post, "/api/payments/razorpay/verify", new
        {
            orderRef = paid.OrderRef,
            razorpayOrderId = paid.RazorpayOrderId,
            razorpayPaymentId = paid.PaymentId,
            razorpaySignature = CheckoutSignature(paid.RazorpayOrderId, paid.PaymentId)
        }, paid.Token);
        var replayBody = await ExpectJson(replay);
        Assert.True(replayBody.GetProperty("verified").GetBoolean());
        Assert.Equal("Paid", replayBody.GetProperty("paymentStatus").GetString());
        Assert.Equal(1, _host.Emails.Count(paid.Email, "confirmed"));

        // Signed capture webhook replays must not reopen or re-email the order.
        var entity = PaymentEntity(paid.PaymentId, paid.RazorpayOrderId, paid.AmountPaise);
        for (var i = 0; i < 2; i++)
        {
            var webhook = await SendWebhookAsync("payment.captured", $"evt_verify_{i}_{Guid.NewGuid():N}",
                "payment", entity);
            await AssertStatus(webhook, HttpStatusCode.OK);
        }

        state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Paid", state.PaymentStatus);
        Assert.Equal(paid.PaymentId, state.ProviderPaymentId);
        Assert.Equal(1, _host.Emails.Count(paid.Email, "confirmed"));

        // A second captured payment id for the same order is ignored, never double-paid.
        var conflicting = await SendWebhookAsync("payment.captured", $"evt_conflict_{Guid.NewGuid():N}",
            "payment", PaymentEntity($"pay_conflict_{Guid.NewGuid():N}", paid.RazorpayOrderId, paid.AmountPaise));
        await AssertStatus(conflicting, HttpStatusCode.OK);
        state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Paid", state.PaymentStatus);
        Assert.Equal(paid.PaymentId, state.ProviderPaymentId);
        Assert.Equal(1, _host.Emails.Count(paid.Email, "confirmed"));

        var badSignature = await SendWebhookAsync("payment.captured", $"evt_bad_{Guid.NewGuid():N}",
            "payment", entity, signatureOverride: "deadbeef");
        await AssertStatus(badSignature, HttpStatusCode.BadRequest);
        Assert.Equal("Paid", (await GetOrderStateAsync(paid.OrderRef)).PaymentStatus);
    }

    [Fact]
    public async Task RefundProcessedWebhook_UpdatesCumulativeRefundsWithoutDoubleCounting()
    {
        var paid = await CreatePaidOrderAsync("refundwebhook", viaCheckoutVerify: false);
        var half = paid.AmountPaise / 2;
        var rest = paid.AmountPaise - half;

        var first = Rzp.AddRefund(paid.PaymentId, half, "processed");
        var firstEntity = RefundEntity(first.Id, paid.PaymentId, half);
        var firstWebhook = await SendWebhookAsync("refund.processed", $"evt_refund_1_{Guid.NewGuid():N}",
            "refund", firstEntity);
        await AssertStatus(firstWebhook, HttpStatusCode.OK);

        var state = await GetOrderStateAsync(paid.OrderRef);
        var expectedFirst = decimal.Round(half / 100m, 2);
        Assert.Equal("PartiallyRefunded", state.PaymentStatus);
        Assert.Equal(expectedFirst, state.RefundedAmount ?? 0m);

        // Duplicate refund.processed must not add the amount again.
        var duplicate = await SendWebhookAsync("refund.processed", $"evt_refund_1_dup_{Guid.NewGuid():N}",
            "refund", firstEntity);
        await AssertStatus(duplicate, HttpStatusCode.OK);
        state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("PartiallyRefunded", state.PaymentStatus);
        Assert.Equal(expectedFirst, state.RefundedAmount ?? 0m);

        var second = Rzp.AddRefund(paid.PaymentId, rest, "processed");
        var secondWebhook = await SendWebhookAsync("refund.processed", $"evt_refund_2_{Guid.NewGuid():N}",
            "refund", RefundEntity(second.Id, paid.PaymentId, rest));
        await AssertStatus(secondWebhook, HttpStatusCode.OK);
        state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Refunded", state.PaymentStatus);
        Assert.Equal(paid.Total, state.RefundedAmount ?? 0m);
    }

    [Fact]
    public async Task CapturedWebhook_ForCancelledOrder_AutoRefundsAndKeepsStockRestored()
    {
        var customer = await NewCustomerAsync("canceledcapture");
        var stockBefore = await GetStockAsync(ProductSlug);
        var order = await PlaceOrderAsync(customer.Token, customer.Email, ProductSlug, 1, Guid.NewGuid().ToString("N"));
        var orderRef = order.GetProperty("ref").GetString()!;
        var rzpOrderId = order.GetProperty("razorpayOrderId").GetString()!;
        var amountPaise = order.GetProperty("razorpayAmount").GetInt64();
        var total = order.GetProperty("total").GetDecimal();

        await AssertStatus(await SendJson(HttpMethod.Post, $"/api/orders/{orderRef}/cancel", token: customer.Token),
            HttpStatusCode.OK);
        Assert.Equal(stockBefore, await GetStockAsync(ProductSlug));

        var paymentId = NewPaymentId();
        Rzp.AddPayment(paymentId, rzpOrderId, amountPaise, captured: true, status: "captured");
        Rzp.SetRefundBehavior(200, "processed");
        var refundCallsBefore = Rzp.RefundPostCalls;

        var webhook = await SendWebhookAsync("payment.captured", $"evt_cancel_capture_{Guid.NewGuid():N}",
            "payment", PaymentEntity(paymentId, rzpOrderId, amountPaise));
        await AssertStatus(webhook, HttpStatusCode.OK);

        var state = await GetOrderStateAsync(orderRef);
        Assert.Equal("Cancelled", state.Status);
        Assert.Equal("Refunded", state.PaymentStatus);
        Assert.Equal(total, state.RefundedAmount ?? 0m);
        Assert.True(state.StockRestored);
        Assert.Equal(stockBefore, await GetStockAsync(ProductSlug));
        Assert.Equal(refundCallsBefore + 1, Rzp.RefundPostCalls);
        Assert.Equal(0, _host.Emails.Count(customer.Email, "confirmed"));
    }

    [Fact]
    public async Task AuthorizedPayment_ForCancelledOrder_IsNotCaptured()
    {
        var customer = await NewCustomerAsync("authorizedcancel");
        var stockBefore = await GetStockAsync(ProductSlug);
        var order = await PlaceOrderAsync(customer.Token, customer.Email, ProductSlug, 1, Guid.NewGuid().ToString("N"));
        var orderRef = order.GetProperty("ref").GetString()!;
        var rzpOrderId = order.GetProperty("razorpayOrderId").GetString()!;
        var amountPaise = order.GetProperty("razorpayAmount").GetInt64();

        await AssertStatus(await SendJson(HttpMethod.Post, $"/api/orders/{orderRef}/cancel", token: customer.Token),
            HttpStatusCode.OK);

        var paymentId = NewPaymentId();
        Rzp.AddPayment(paymentId, rzpOrderId, amountPaise, captured: false, status: "authorized");
        var captureCallsBefore = Rzp.CaptureCalls;
        var refundCallsBefore = Rzp.RefundPostCalls;

        var verify = await SendJson(HttpMethod.Post, "/api/payments/razorpay/verify", new
        {
            orderRef,
            razorpayOrderId = rzpOrderId,
            razorpayPaymentId = paymentId,
            razorpaySignature = CheckoutSignature(rzpOrderId, paymentId)
        }, customer.Token);
        await AssertStatus(verify, HttpStatusCode.Conflict);

        var state = await GetOrderStateAsync(orderRef);
        Assert.Equal("Cancelled", state.Status);
        Assert.Equal("Failed", state.PaymentStatus);
        Assert.Equal(stockBefore, await GetStockAsync(ProductSlug));
        Assert.Equal(captureCallsBefore, Rzp.CaptureCalls);
        Assert.Equal(refundCallsBefore, Rzp.RefundPostCalls);
    }

    [Fact]
    public async Task ImmediateRefundFailure_RestoresPaid_AndRetryCompletesRefund()
    {
        var admin = await AdminTokenAsync();
        var paid = await CreatePaidOrderAsync("refundfailed", viaCheckoutVerify: false);

        Rzp.SetRefundBehavior(200, "failed");
        var callsBefore = Rzp.RefundPostCalls;
        var failed = await SendJson(HttpMethod.Post, $"/api/admin/orders/{paid.OrderRef}/refund", new { }, admin);
        await AssertStatus(failed, HttpStatusCode.BadRequest);
        var failedBody = await ReadJson(failed);
        Assert.Contains("Razorpay rejected the refund", failedBody.GetProperty("message").GetString());

        var state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Paid", state.PaymentStatus);
        Assert.Equal(0m, state.RefundedAmount ?? 0m);
        Assert.Null(state.ProviderRefundId);
        Assert.Equal(callsBefore + 1, Rzp.RefundPostCalls);

        Rzp.SetRefundBehavior(200, "processed");
        var retry = await SendJson(HttpMethod.Post, $"/api/admin/orders/{paid.OrderRef}/refund", new { }, admin);
        var retryBody = await ExpectJson(retry);
        Assert.Equal("Refunded", retryBody.GetProperty("paymentStatus").GetString());
        Assert.Equal(paid.Total, retryBody.GetProperty("refundedAmount").GetDecimal());
        Assert.False(retryBody.GetProperty("pending").GetBoolean());
        Assert.Equal("Refund completed.", retryBody.GetProperty("message").GetString());

        state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Refunded", state.PaymentStatus);
        Assert.Equal(paid.Total, state.RefundedAmount ?? 0m);
        Assert.Equal(callsBefore + 2, Rzp.RefundPostCalls);
    }

    [Fact]
    public async Task PendingRefund_ReconcilesProcessedGatewayRefund_WithoutIssuingSecondRefund()
    {
        var admin = await AdminTokenAsync();
        var paid = await CreatePaidOrderAsync("refundpending", viaCheckoutVerify: false);

        // Both the refund call and the immediate status check are unreachable,
        // leaving the payment claimed as RefundPending.
        Rzp.SetRefundBehavior(httpStatus: 500, mode: "processed", listHttpStatus: 500);
        var callsBefore = Rzp.RefundPostCalls;
        var pending = await SendJson(HttpMethod.Post, $"/api/admin/orders/{paid.OrderRef}/refund", new { }, admin);
        var pendingBody = await ExpectJson(pending);
        Assert.True(pendingBody.GetProperty("pending").GetBoolean());
        Assert.Equal("RefundPending", pendingBody.GetProperty("paymentStatus").GetString());
        Assert.Equal(callsBefore + 1, Rzp.RefundPostCalls);

        var state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("RefundPending", state.PaymentStatus);
        Assert.Equal(0m, state.RefundedAmount ?? 0m);

        // The refund actually reached Razorpay. Reconciliation must find it in the
        // refund list, mark the payment Refunded, and NOT issue a duplicate refund.
        Rzp.SetRefundBehavior(200, "processed", 200);
        var gatewayRefund = Rzp.AddRefund(paid.PaymentId, paid.AmountPaise, "processed");
        var reconcile = await SendJson(HttpMethod.Post, $"/api/admin/orders/{paid.OrderRef}/refund", new { }, admin);
        var reconcileBody = await ExpectJson(reconcile);
        Assert.False(reconcileBody.GetProperty("pending").GetBoolean());
        Assert.Equal("Refunded", reconcileBody.GetProperty("paymentStatus").GetString());
        Assert.Equal(paid.Total, reconcileBody.GetProperty("refundedAmount").GetDecimal());
        Assert.Equal("Refund completed.", reconcileBody.GetProperty("message").GetString());
        Assert.Equal(gatewayRefund.Id, reconcileBody.GetProperty("providerRefundId").GetString());

        state = await GetOrderStateAsync(paid.OrderRef);
        Assert.Equal("Refunded", state.PaymentStatus);
        Assert.Equal(paid.Total, state.RefundedAmount ?? 0m);
        Assert.Equal(callsBefore + 1, Rzp.RefundPostCalls);
    }

    [Fact]
    public async Task ExpirySweep_CancelsStaleFailedPayment_AndRestoresStock()
    {
        var customer = await NewCustomerAsync("expiry");
        var stockBefore = await GetStockAsync(ProductSlug);
        var order = await PlaceOrderAsync(customer.Token, customer.Email, ProductSlug, 1, Guid.NewGuid().ToString("N"));
        var orderRef = order.GetProperty("ref").GetString()!;
        var rzpOrderId = order.GetProperty("razorpayOrderId").GetString()!;
        var amountPaise = order.GetProperty("razorpayAmount").GetInt64();

        // A payment failure webhook leaves the order Processing + Payment Failed so
        // the customer can retry within the expiry window.
        var failed = await SendWebhookAsync("payment.failed", $"evt_failed_{Guid.NewGuid():N}", "payment",
            new Dictionary<string, object?>
            {
                ["id"] = NewPaymentId(),
                ["order_id"] = rzpOrderId,
                ["amount"] = amountPaise,
                ["currency"] = "INR"
            });
        await AssertStatus(failed, HttpStatusCode.OK);
        var beforeExpiry = await GetOrderStateAsync(orderRef);
        Assert.Equal("Processing", beforeExpiry.Status);
        Assert.Equal("Failed", beforeExpiry.PaymentStatus);
        Assert.Equal(stockBefore - 1, await GetStockAsync(ProductSlug));

        await WithDbAsync(db => db.Orders.Where(o => o.Ref == orderRef)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.PlacedAt, DateTime.UtcNow.AddMinutes(-31))));

        OrderState? state = null;
        var deadline = DateTime.UtcNow.AddSeconds(20);
        while (DateTime.UtcNow < deadline)
        {
            state = await GetOrderStateAsync(orderRef);
            if (state.Status == "Cancelled") break;
            await Task.Delay(500);
        }

        Assert.NotNull(state);
        Assert.Equal("Cancelled", state!.Status);
        Assert.Equal("Failed", state.PaymentStatus);
        Assert.True(state.StockRestored);
        Assert.Equal(stockBefore, await GetStockAsync(ProductSlug));
    }

    // ------------------------------------------------------------------ helpers

    private sealed record Customer(string Email, string Token);
    private sealed record PaidOrder(
        string Email, string Token, string OrderRef, string RazorpayOrderId,
        string PaymentId, long AmountPaise, decimal Total);
    private sealed record OrderState(
        string Status, bool StockRestored, string PaymentStatus, string? ProviderPaymentId,
        string? ProviderRefundId, decimal? RefundedAmount, DateTime? ConfirmationEmailSentAt);

    private async Task<OrderState> GetOrderStateAsync(string orderRef) =>
        await WithDbAsync(db => db.Orders.AsNoTracking()
            .Where(o => o.Ref == orderRef)
            .Select(o => new OrderState(
                o.Status,
                o.StockRestored,
                o.Payment != null ? o.Payment.Status : "Missing",
                o.Payment != null ? o.Payment.ProviderPaymentId : null,
                o.Payment != null ? o.Payment.ProviderRefundId : null,
                o.Payment != null ? o.Payment.RefundedAmount : null,
                o.ConfirmationEmailSentAt))
            .SingleAsync());

    private async Task<int> GetStockAsync(string slug) =>
        await WithDbAsync(db => db.Products.AsNoTracking()
            .Where(p => p.Slug == slug)
            .Select(p => p.Stock)
            .SingleAsync());

    private async Task<T> WithDbAsync<T>(Func<AppDbContext, Task<T>> action)
    {
        using var scope = _host.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        return await action(db);
    }

    private async Task WithDbAsync(Func<AppDbContext, Task> action)
    {
        using var scope = _host.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await action(db);
    }

    private async Task<Customer> NewCustomerAsync(string prefix)
    {
        var email = UniqueEmail(prefix);
        var token = await RegisterAndVerifyAsync(email, CustomerPassword);
        return new Customer(email, token);
    }

    private async Task<string> RegisterAndVerifyAsync(string email, string password)
    {
        var register = await SendJson(HttpMethod.Post, "/api/auth/register",
            new { name = "Test Customer", email, password });
        await AssertStatus(register, HttpStatusCode.OK);
        var code = _host.Emails.LatestCode(email, "verification");
        var verify = await SendJson(HttpMethod.Post, "/api/auth/verify-otp", new { email, code });
        await AssertStatus(verify, HttpStatusCode.OK);
        return (await ReadJson(verify)).GetProperty("token").GetString()!;
    }

    private async Task<string> LoginTokenAsync(string email, string password)
    {
        var login = await SendJson(HttpMethod.Post, "/api/auth/login", new { email, password });
        var body = await ExpectJson(login);
        return body.GetProperty("token").GetString()!;
    }

    private Task<string> AdminTokenAsync() => LoginTokenAsync(ApiTestHost.AdminEmail, ApiTestHost.AdminPassword);

    private async Task<JsonElement> PlaceOrderAsync(
        string token, string email, string slug, int qty, string idempotencyKey)
    {
        var order = await SendJson(HttpMethod.Post, "/api/orders", new
        {
            name = "Test Customer",
            email,
            phone = "9876543210",
            paymentMethod = "UPI",
            deliveryLine1 = "123 Test Street",
            deliveryCity = "Bengaluru",
            deliveryState = "Karnataka",
            deliveryZip = "560001",
            billingLine1 = "",
            billingCity = "",
            billingState = "",
            billingZip = "",
            items = new[] { new { slug, qty } },
            idempotencyKey
        }, token);
        return await ExpectJson(order);
    }

    private async Task<PaidOrder> CreatePaidOrderAsync(string prefix, bool viaCheckoutVerify)
    {
        var customer = await NewCustomerAsync(prefix);
        var order = await PlaceOrderAsync(customer.Token, customer.Email, ProductSlug, 1, Guid.NewGuid().ToString("N"));
        var orderRef = order.GetProperty("ref").GetString()!;
        var razorpayOrderId = order.GetProperty("razorpayOrderId").GetString()!;
        var amountPaise = order.GetProperty("razorpayAmount").GetInt64();
        var total = order.GetProperty("total").GetDecimal();
        var paymentId = NewPaymentId();
        Rzp.AddPayment(paymentId, razorpayOrderId, amountPaise, captured: true, status: "captured");

        if (viaCheckoutVerify)
        {
            var verify = await SendJson(HttpMethod.Post, "/api/payments/razorpay/verify", new
            {
                orderRef,
                razorpayOrderId,
                razorpayPaymentId = paymentId,
                razorpaySignature = CheckoutSignature(razorpayOrderId, paymentId)
            }, customer.Token);
            var verifyBody = await ExpectJson(verify);
            Assert.True(verifyBody.GetProperty("verified").GetBoolean());
        }
        else
        {
            var webhook = await SendWebhookAsync("payment.captured", $"evt_paid_{Guid.NewGuid():N}",
                "payment", PaymentEntity(paymentId, razorpayOrderId, amountPaise));
            await AssertStatus(webhook, HttpStatusCode.OK);
        }

        return new PaidOrder(customer.Email, customer.Token, orderRef, razorpayOrderId, paymentId, amountPaise, total);
    }

    private async Task<HttpResponseMessage> SendJson(
        HttpMethod method, string path, object? body = null, string? token = null)
    {
        var request = new HttpRequestMessage(method, path);
        if (!string.IsNullOrWhiteSpace(token))
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null)
            request.Content = JsonContent.Create(body);
        return await _host.Client.SendAsync(request);
    }

    private async Task<HttpResponseMessage> SendEnvelopeAsync(string envelopeJson)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/forgot-password")
        {
            Content = new StringContent(envelopeJson, Encoding.UTF8, "application/vnd.vannu.envelope+json")
        };
        return await _host.Client.SendAsync(request);
    }

    private async Task<HttpResponseMessage> SendWebhookAsync(
        string eventName, string eventId, string container, object entity, string? signatureOverride = null)
    {
        var raw = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["id"] = eventId,
            ["event"] = eventName,
            ["payload"] = new Dictionary<string, object?>
            {
                [container] = new Dictionary<string, object?> { ["entity"] = entity }
            }
        });
        var signature = signatureOverride ?? HmacHex(ApiTestHost.WebhookSecret, raw);
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/payments/razorpay/webhook")
        {
            Content = new StringContent(raw, Encoding.UTF8, "application/json")
        };
        request.Headers.TryAddWithoutValidation("X-Razorpay-Signature", signature);
        request.Headers.TryAddWithoutValidation("X-Razorpay-Event-Id", eventId);
        return await _host.Client.SendAsync(request);
    }

    private static Dictionary<string, object?> PaymentEntity(string paymentId, string orderId, long amountPaise) =>
        new()
        {
            ["id"] = paymentId,
            ["order_id"] = orderId,
            ["amount"] = amountPaise,
            ["currency"] = "INR",
            ["status"] = "captured",
            ["method"] = "upi"
        };

    private static Dictionary<string, object?> RefundEntity(string refundId, string paymentId, long amountPaise) =>
        new()
        {
            ["id"] = refundId,
            ["payment_id"] = paymentId,
            ["amount"] = amountPaise,
            ["status"] = "processed"
        };

    private static string CheckoutSignature(string razorpayOrderId, string paymentId) =>
        HmacHex(ApiTestHost.RazorpayKeySecret, $"{razorpayOrderId}|{paymentId}");

    private static string HmacHex(string secret, string payload) =>
        Convert.ToHexString(HMACSHA256.HashData(
            Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(payload))).ToLowerInvariant();

    private static string NewPaymentId() => $"pay_test_{Guid.NewGuid():N}"[..32];

    private static string UniqueEmail(string prefix) =>
        $"{prefix}-{Guid.NewGuid():N}@example.invalid";

    private static async Task AssertStatus(HttpResponseMessage response, HttpStatusCode expected)
    {
        if (response.StatusCode == expected) return;
        var body = response.Content is null ? "" : await response.Content.ReadAsStringAsync();
        Assert.Fail($"Expected HTTP {(int)expected} {expected}, got {(int)response.StatusCode} {response.StatusCode}. Body: {body}");
    }

    private static async Task<JsonElement> ReadJson(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.False(string.IsNullOrWhiteSpace(text), "Expected a JSON response body.");
        using var doc = JsonDocument.Parse(text);
        return doc.RootElement.Clone();
    }

    private static async Task<JsonElement> ExpectJson(
        HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        await AssertStatus(response, expected);
        return await ReadJson(response);
    }

    private static string EncryptEnvelope(object body, long timestampMs, string replayNonce)
    {
        var plain = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["ts"] = timestampMs,
            ["nonce"] = replayNonce,
            ["body"] = body
        });
        var key = Convert.FromBase64String(ApiTestHost.AesKeyBase64);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var plainBytes = Encoding.UTF8.GetBytes(plain);
        var cipher = new byte[plainBytes.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(key, 16))
            aes.Encrypt(nonce, plainBytes, cipher, tag);

        var data = new byte[cipher.Length + tag.Length];
        Buffer.BlockCopy(cipher, 0, data, 0, cipher.Length);
        Buffer.BlockCopy(tag, 0, data, cipher.Length, tag.Length);

        return JsonSerializer.Serialize(new
        {
            v = 1,
            iv = Convert.ToBase64String(nonce),
            data = Convert.ToBase64String(data)
        });
    }

    private static JsonElement DecryptEnvelopeBody(JsonElement envelope, string keyBase64)
    {
        var key = Convert.FromBase64String(keyBase64);
        var nonce = Convert.FromBase64String(envelope.GetProperty("iv").GetString()!);
        var bytes = Convert.FromBase64String(envelope.GetProperty("data").GetString()!);
        var cipher = bytes[..^16];
        var tag = bytes[^16..];
        var plain = new byte[cipher.Length];
        using (var aes = new AesGcm(key, 16))
            aes.Decrypt(nonce, cipher, tag, plain);

        using var doc = JsonDocument.Parse(plain);
        Assert.True(doc.RootElement.GetProperty("ts").GetInt64() > 0);
        Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("nonce").GetString()));
        return doc.RootElement.GetProperty("body").Clone();
    }
}
