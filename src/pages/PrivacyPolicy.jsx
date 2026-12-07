import LegalPageLayout from "../components/layout/LegalPageLayout";
import Seo from "../components/common/Seo";
import { useStoreConfig } from "../context/StoreConfigContext";

export default function PrivacyPolicy() {
  const { config } = useStoreConfig();
  const email = config.supportEmail || config.email;
  const store = config.legalName || config.name || "Vannu";

  return (
    <LegalPageLayout title="Privacy Policy" updated="December 05, 2026">
      <Seo
        title="Privacy Policy"
        description={`Read ${store}'s privacy policy — what data we collect, how it is used, and the choices you have.`}
        path="/privacy-policy"
      />
      <p>
        {store} ("we", "our", or "us") respects your privacy. This policy explains what information
        we collect, how we use it, and the choices you have. By using our website or services, you
        agree to the practices described below.
      </p>

      <h2>1. Information We Collect</h2>
      <p>
        We collect the information you provide when you create an account or place an order: your
        name, email address, phone number, delivery and billing addresses, and order history. We
        also store a one-way hash of your password and the verification codes sent to your email.
        Payment card and UPI credentials are handled directly by our payment partner, Razorpay; we
        do not store your full card number or UPI PIN.
      </p>

      <h2>2. Browser Storage</h2>
      <p>
        The storefront keeps your sign-in token and shopping basket in your browser's local storage
        so you stay signed in and do not lose your cart. We do not currently use advertising
        cookies or third-party analytics. If that changes, this policy and the site's consent
        controls will be updated before any such tool is enabled.
      </p>

      <h2>3. How We Use Your Information</h2>
      <p>
        We use your information to process and deliver orders, send order confirmations and
        verification codes, provide customer support, prevent fraud and abuse, and meet legal and
        tax obligations. We do not send marketing email unless you explicitly opt in, and every
        marketing message will include an unsubscribe link.
      </p>

      <h2>4. Sharing of Information</h2>
      <p>
        We do not sell your personal information. We share only what is necessary with service
        providers who help us operate: Razorpay for payments, courier partners for delivery, and
        our email provider for transactional messages. We may also disclose information when
        required by law or to protect our legal rights.
      </p>

      <h2>5. Data Security</h2>
      <p>
        Passwords are stored using a one-way hash. Authentication and checkout payloads are
        encrypted in transit, and production traffic is served over HTTPS. No method of
        transmission or storage is completely secure, but we work to protect your data using
        industry-standard practices.
      </p>

      <h2>6. Data Retention</h2>
      <p>
        We retain account and order records for as long as needed to provide the service and to
        meet tax, accounting and legal requirements. When data is no longer needed, we delete or
        anonymise it.
      </p>

      <h2>7. Your Rights</h2>
      <p>
        You can access and update your profile and addresses from your account, and you can request
        a copy or deletion of your personal data by contacting us. We may need to retain certain
        order records where the law requires it.
      </p>

      <h2>8. Children's Privacy</h2>
      <p>
        Our services are not directed to children under 18, and we do not knowingly collect
        personal information from children. If we learn that a child has provided personal data,
        we will delete it.
      </p>

      <h2>9. Changes to This Policy</h2>
      <p>
        We may update this Privacy Policy from time to time. The latest version will always be
        posted on this page with an updated "Last updated" date.
      </p>

      <h2>10. Contact Us</h2>
      <p>
        If you have questions about this Privacy Policy or our data practices, contact us
        {email ? <> at <strong>{email}</strong></> : " using the details on our Contact Us page"}.
      </p>
    </LegalPageLayout>
  );
}
