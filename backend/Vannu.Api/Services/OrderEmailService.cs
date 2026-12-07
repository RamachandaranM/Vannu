using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Vannu.Api.Data;

namespace Vannu.Api.Services;

/// <summary>
/// Sends the paid-order confirmation email exactly once. A conditional update
/// claims the send first, so concurrent Razorpay webhooks can't double-send.
/// Email failures never fail the payment; the admin can resend later.
/// </summary>
public sealed class OrderEmailService
{
    private readonly AppDbContext _db;
    private readonly IEmailSender _email;
    private readonly StoreProfileService _storeProfile;
    private readonly ILogger<OrderEmailService> _log;

    public OrderEmailService(
        AppDbContext db,
        IEmailSender email,
        StoreProfileService storeProfile,
        ILogger<OrderEmailService> log)
    {
        _db = db;
        _email = email;
        _storeProfile = storeProfile;
        _log = log;
    }

    public async Task<bool> SendConfirmationAsync(string orderRef, CancellationToken ct = default)
    {
        var order = await _db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .SingleOrDefaultAsync(o => o.Ref == orderRef, ct);

        if (order is null) return false;
        if (order.Status == "Cancelled") return false;
        if (order.Payment?.Status is not ("Paid" or "PartiallyRefunded")) return false;
        if (order.ConfirmationEmailSentAt is not null) return true;
        if (string.IsNullOrWhiteSpace(order.CustomerEmail)) return false;

        // Claim the send atomically; a second webhook sees the timestamp and stops.
        var claimed = await _db.Orders
            .Where(o => o.Id == order.Id && o.ConfirmationEmailSentAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.ConfirmationEmailSentAt, DateTime.UtcNow), ct);
        if (claimed == 0) return true;

        try
        {
            var profile = await _storeProfile.GetAsync(ct);
            await _email.SendAsync(
                order.CustomerEmail,
                $"Order {order.Ref} confirmed — {profile.Name}",
                BuildHtml(order, profile));
            _log.LogInformation("Order confirmation email sent for {OrderRef} to {Email}.",
                order.Ref, order.CustomerEmail);
            return true;
        }
        catch (Exception ex)
        {
            // Release the claim so a later retry can try again.
            await _db.Orders
                .Where(o => o.Id == order.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(o => o.ConfirmationEmailSentAt, (DateTime?)null), ct);
            _log.LogError(ex, "Order confirmation email failed for {OrderRef}.", order.Ref);
            return false;
        }
    }

    private static string BuildHtml(Models.Order order, Models.StoreProfile profile)
    {
        var storeName = WebUtility.HtmlEncode(profile.Name);
        var storeUrl = profile.StoreUrl.TrimEnd('/');
        var support = StoreProfileService.SupportEmailFor(profile);
        var items = new StringBuilder();

        foreach (var item in order.Items)
        {
            items.Append(
                "<tr>" +
                $"<td style=\"padding:8px 0;border-bottom:1px solid #e5e7eb\">{WebUtility.HtmlEncode(item.ProductName)} × {item.Qty}</td>" +
                $"<td style=\"padding:8px 0;border-bottom:1px solid #e5e7eb;text-align:right\">₹{item.UnitPrice * item.Qty:N2}</td>" +
                "</tr>");
        }

        var delivery = WebUtility.HtmlEncode(
            $"{order.DeliveryLine1}, {order.DeliveryCity}, {order.DeliveryState} – {order.DeliveryZip}");
        var paymentId = WebUtility.HtmlEncode(order.Payment?.ProviderPaymentId ?? "—");
        var orderLink = string.IsNullOrWhiteSpace(storeUrl)
            ? ""
            : $"<p style=\"margin:24px 0\"><a href=\"{WebUtility.HtmlEncode(storeUrl)}/profile/orders\" " +
              "style=\"background:#1f6b3a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none\">" +
              "View your order</a></p>";

        return $"""
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111827">
              <h2 style="color:#1f6b3a">Thank you for your order</h2>
              <p>Hi {WebUtility.HtmlEncode(order.CustomerName)},</p>
              <p>We've received your payment and your order <strong>{WebUtility.HtmlEncode(order.Ref)}</strong> is confirmed.</p>
              <table style="width:100%;border-collapse:collapse;font-size:14px">
                <tbody>{items}</tbody>
              </table>
              <p style="font-size:14px">
                Subtotal: ₹{order.Subtotal:N2}<br />
                Shipping: {(order.Shipping == 0 ? "Free" : $"₹{order.Shipping:N2}")}<br />
                <strong>Total paid: ₹{order.Total:N2}</strong>
              </p>
              <p style="font-size:14px"><strong>Delivery address</strong><br />{delivery}</p>
              <p style="font-size:14px"><strong>Payment reference</strong><br />{paymentId}</p>
              {orderLink}
              <p style="font-size:13px;color:#6b7280">
                Estimated delivery: 4–7 working days. Questions? Reply to this email
                {(string.IsNullOrWhiteSpace(support) ? "" : $"or contact {WebUtility.HtmlEncode(support)}")}.
              </p>
              <p style="font-size:13px;color:#6b7280">— {storeName}</p>
            </div>
            """;
    }
}
