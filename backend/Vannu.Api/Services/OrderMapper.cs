using Vannu.Api.Models;

namespace Vannu.Api.Services;

/// <summary>One canonical order shape for every endpoint (customer history, single order, admin table).
/// Keys match what the SPA components render (id/date/customer/paymentMethod/items/billing/delivery).</summary>
public static class OrderMapper
{
    public static object ToDto(Order o) => new
    {
        id = o.Ref,
        date = o.PlacedAt,
        status = o.Status,
        customer = string.IsNullOrWhiteSpace(o.CustomerName) ? o.User?.Name ?? "Guest" : o.CustomerName,
        email = string.IsNullOrWhiteSpace(o.CustomerEmail) ? o.User?.Email ?? "" : o.CustomerEmail,
        phone = string.IsNullOrWhiteSpace(o.CustomerPhone) ? o.User?.Phone ?? "" : o.CustomerPhone,
        subtotal = o.Subtotal,
        shipping = o.Shipping,
        codFee = o.CodFee,
        total = o.Total,
        paymentMethod = o.Payment != null
            ? o.Payment.Method
            : o.CodFee > 0 ? "COD" : "Unknown",
        paymentStatus = o.Payment != null
            ? o.Payment.Status
            : o.CodFee > 0 ? "COD" : "Unknown",
        paymentId = o.Payment == null ? null : o.Payment.ProviderPaymentId,
        paidAt = o.Payment?.PaidAt,
        refundedAmount = o.Payment?.RefundedAmount,
        refundedAt = o.Payment?.RefundedAt,
        providerRefundId = o.Payment?.ProviderRefundId,
        stockRestored = o.StockRestored,
        confirmationEmailSentAt = o.ConfirmationEmailSentAt,
        items = o.Items.Select(i => new
        {
            id = i.ProductSlug,
            name = i.ProductName,
            qty = i.Qty,
            price = i.UnitPrice,
            image = i.Product != null ? i.Product.Image : null,
            meta = i.Product != null ? i.Product.Meta : null
        }),
        billing = new { line1 = o.BillingLine1, city = o.BillingCity, state = o.BillingState, zip = o.BillingZip },
        delivery = new { line1 = o.DeliveryLine1, city = o.DeliveryCity, state = o.DeliveryState, zip = o.DeliveryZip }
    };
}
