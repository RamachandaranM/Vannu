import LegalPageLayout from "../components/layout/LegalPageLayout";
import SocialLinks from "../components/common/SocialLinks";
import Seo from "../components/common/Seo";
import { useStoreConfig } from "../context/StoreConfigContext";

export default function ContactUs() {
  const { config } = useStoreConfig();
  const email = config.supportEmail || config.email;
  const phone = config.phone;
  const address = config.address;

  return (
    <LegalPageLayout title="Contact Us" updated="October 01, 2026">
      <Seo
        title="Contact Us"
        description={`Contact ${config.name || "Vannu"} for order support, refunds and product questions.`}
        path="/contact-us"
      />
      <p>
        We'd love to hear from you. Whether you have a question about an order, a product, or just
        want to say hello, reach out to us using any of the methods below.
      </p>

      {email ? (
        <>
          <h2>Email</h2>
          <p>
            For order support, refunds, and general queries:<br />
            <strong>{email}</strong><br />
            <span className="text-text-muted">We typically respond within 24–48 hours.</span>
          </p>
        </>
      ) : (
        <>
          <h2>Email</h2>
          <p className="text-text-muted">
            Our support email is being configured. Please use the contact details on your order
            confirmation, or check back shortly.
          </p>
        </>
      )}

      {phone && (
        <>
          <h2>Phone</h2>
          <p>
            Monday to Saturday, 9:00 AM – 6:00 PM IST<br />
            <strong>{phone}</strong>
          </p>
        </>
      )}

      {address && (
        <>
          <h2>Registered Office</h2>
          <p>
            {config.legalName || config.name || "Vannu"}<br />
            {address}
          </p>
        </>
      )}

      {(config.instagramUrl || config.facebookUrl || config.youtubeUrl) && (
        <>
          <h2>Follow Us</h2>
          <p>New products, offers and updates from {config.name || "Vannu"}:</p>
          <SocialLinks className="mt-3" size={18} />
        </>
      )}

      <h2>Order-Specific Queries</h2>
      <p>
        Please include your <strong>Order ID</strong> when contacting us about an existing order so
        we can assist you faster. You can also view and cancel eligible orders from{" "}
        <strong>My Orders</strong> in your profile.
      </p>
    </LegalPageLayout>
  );
}
