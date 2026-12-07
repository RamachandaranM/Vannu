import LegalPageLayout from "../components/layout/LegalPageLayout";
import Seo from "../components/common/Seo";
import { useStoreConfig } from "../context/StoreConfigContext";

export default function TermsAndConditions() {
  const { config } = useStoreConfig();
  const store = config.legalName || config.name || "Vannu";
  const jurisdiction = config.state
    ? `courts located in ${config.state}, India`
    : "courts located in India";

  return (
    <LegalPageLayout title="Terms & Conditions" updated="December 05, 2026">
      <Seo
        title="Terms & Conditions"
        description={`Terms and conditions for using ${store} and purchasing our fruit powders.`}
        path="/terms-and-conditions"
      />
      <p>
        Welcome to {store}. These Terms & Conditions govern your use of our website and the
        purchase of products from us. By accessing or using the site, you agree to these terms. If
        you do not agree, please do not use our services.
      </p>

      <h2>1. Eligibility & Use of the Website</h2>
      <p>
        By placing an order you confirm that you are at least 18 years old and legally able to
        enter into a contract. You agree to use the website only for lawful purposes and not to
        infringe the rights of others or interfere with the site. You are responsible for the
        accuracy of the information you provide during registration and checkout.
      </p>

      <h2>2. Products & Pricing</h2>
      <p>
        We work to display product information, images and prices accurately, but we do not warrant
        that every description or image is error-free. All prices are in Indian Rupees (INR) and
        include applicable GST unless stated otherwise. We may change prices at any time; changes
        do not affect orders already placed.
      </p>

      <h2>3. Orders & Payment</h2>
      <p>
        Placing an order is an offer to buy the selected items, and we may accept or decline it.
        Payment is processed securely by Razorpay using the methods enabled on your checkout —
        typically UPI, cards and netbanking. An order is confirmed once payment is captured and you
        receive a confirmation email.
      </p>

      <h2>4. Account Responsibilities</h2>
      <p>
        If you create an account, keep your login credentials confidential and notify us promptly
        of any unauthorised use. You are responsible for activity that occurs under your account.
      </p>

      <h2>5. Intellectual Property</h2>
      <p>
        All content on this website — text, graphics, logos, images and software — belongs to
        {store} or its licensors and is protected by applicable intellectual property laws. Do not
        reproduce or use it without prior written consent.
      </p>

      <h2>6. Limitation of Liability</h2>
      <p>
        To the fullest extent permitted by law, {store} is not liable for indirect, incidental,
        special or consequential damages arising from your use of the website or the purchase of
        products, including loss of data, profits or business.
      </p>

      <h2>7. Governing Law</h2>
      <p>
        These terms are governed by the laws of India. Disputes are subject to the exclusive
        jurisdiction of the {jurisdiction}.
      </p>

      <h2>8. Changes to These Terms</h2>
      <p>
        We may update these Terms & Conditions from time to time. The latest version will always be
        posted on this page with an updated "Last updated" date. Continued use of the site after
        changes means you accept the revised terms.
      </p>
    </LegalPageLayout>
  );
}
