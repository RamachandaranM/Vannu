import LegalPageLayout from "../components/layout/LegalPageLayout";
import Seo from "../components/common/Seo";
import { useStoreConfig } from "../context/StoreConfigContext";
import { inr } from "../utils/format";

export default function ShippingPolicy() {
  const { config } = useStoreConfig();
  const email = config.supportEmail || config.email;
  const freeOver = Number(config.freeShippingOver ?? 500);
  const flat = Number(config.shipping ?? 49);

  return (
    <LegalPageLayout title="Shipping Policy" updated="December 05, 2026">
      <Seo
        title="Shipping Policy"
        description={`Shipping timelines, charges and delivery information for ${config.name || "Vannu"} orders across India.`}
        path="/shipping-policy"
      />
      <p>
        This policy explains how orders are packed, dispatched and delivered.
      </p>

      <h2>1. Dispatch Time</h2>
      <p>
        Orders are usually packed and handed to our courier within 1–2 business days. Orders placed
        after 4:00 PM IST, on Sundays, or on public holidays are processed on the next business day.
      </p>

      <h2>2. Delivery Timeline</h2>
      <p>
        Most orders arrive within <strong>4–7 working days</strong>. Remote or pin-code-restricted
        areas may take longer. Delivery estimates are indicative and can vary because of courier
        delays, weather, or other circumstances outside our control.
      </p>

      <h2>3. Shipping Charges</h2>
      <p>
        Shipping is <strong>free on orders above {inr(freeOver)}</strong>. For orders of{" "}
        {inr(freeOver)} or less, a flat shipping fee of <strong>{inr(flat)}</strong> applies. The
        exact charge is always shown at checkout before payment.
      </p>

      <h2>4. Order Status & Tracking</h2>
      <p>
        You can follow your order's fulfilment status in <strong>My Orders</strong>. Automated
        courier tracking links are not yet available on the website; if you need shipment tracking,
        contact us with your order ID and we will share the latest update.
      </p>

      <h2>5. Shipping Partner</h2>
      <p>
        We ship through reputable courier partners. For delivery-related questions, contact us with
        your order ID.
      </p>

      <h2>6. Damaged or Incorrect Shipments</h2>
      <p>
        If your order arrives damaged or you receive the wrong item, contact us within 48 hours of
        delivery with your order ID and photographs. We will arrange a replacement or refund under
        our Refund Policy.
        {email ? <> You can reach us at <strong>{email}</strong>.</> : null}
      </p>
    </LegalPageLayout>
  );
}
