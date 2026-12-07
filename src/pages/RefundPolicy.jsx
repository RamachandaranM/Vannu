import LegalPageLayout from "../components/layout/LegalPageLayout";
import Seo from "../components/common/Seo";
import { useStoreConfig } from "../context/StoreConfigContext";

export default function RefundPolicy() {
  const { config } = useStoreConfig();
  const email = config.supportEmail || config.email;
  const store = config.legalName || config.name || "Vannu";

  return (
    <LegalPageLayout title="Refund & Cancellation Policy" updated="December 05, 2026">
      <Seo
        title="Refund & Cancellation Policy"
        description={`${store}'s refund and cancellation policy — cancelling an order, returns for damaged items, and refund timelines.`}
        path="/refund-policy"
      />
      <p>
        We want you to be happy with every purchase. This policy explains how cancellations,
        returns and refunds work.
      </p>

      <h2>1. Cancelling an Order</h2>
      <p>
        You can cancel an order yourself from <strong>My Orders</strong> while it is still in the
        <strong> Processing</strong> stage (before dispatch). Reserved stock is released
        immediately. If the order was already paid, the refund is initiated to the original payment
        method automatically.
      </p>
      <p>
        Once an order has been dispatched it can no longer be cancelled from the website. In that
        case, contact us and we will help where possible.
      </p>

      <h2>2. Returns for Damaged or Incorrect Items</h2>
      <p>
        Please contact us within <strong>48 hours of delivery</strong> if:
      </p>
      <p>
        • The product arrived damaged or defective.<br />
        • You received a different item from what you ordered.<br />
        • The product was expired or near expiry on delivery.
      </p>
      <p>
        Include your order ID and clear photographs of the issue. Once verified, we will arrange a
        replacement or a refund. Returns are handled by our support team; there is no automated
        return-shipping flow on the website.
      </p>

      <h2>3. Non-Returnable Items</h2>
      <p>
        Because these are food products, we cannot accept returns for items that have been opened,
        consumed, or have a broken seal — except where the item was damaged, defective, or
        incorrectly delivered. This protects quality and hygiene.
      </p>

      <h2>4. Refund Timeline</h2>
      <p>
        Approved refunds are sent back to the original payment method through Razorpay. Razorpay
        and your bank typically take <strong>5–7 business days</strong> to credit the amount. For
        UPI and netbanking, the refund goes back to the source account. The exact timing depends on
        your bank or payment provider.
      </p>

      <h2>5. Return Shipping</h2>
      <p>
        If the return is due to damage, a defect, or an incorrect item, we bear the return shipping
        cost. For other situations, any return-shipping charge will be explained during support
        resolution.
      </p>

      <h2>6. Refund Queries</h2>
      <p>
        To check a refund status, contact us
        {email ? <> at <strong>{email}</strong></> : " using the details on our Contact Us page"} with
        your order and payment IDs.
      </p>
    </LegalPageLayout>
  );
}
