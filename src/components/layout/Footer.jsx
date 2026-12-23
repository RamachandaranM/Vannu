import { Link } from "react-router-dom";
import logo from "../../assets/logo.jpg";
import SocialLinks from "../common/SocialLinks";
import { useStoreConfig } from "../../context/StoreConfigContext";

const POLICY_LINKS = [
  { to: "/privacy-policy", label: "Privacy Policy" },
  { to: "/terms-and-conditions", label: "Terms & Conditions" },
  { to: "/shipping-policy", label: "Shipping Policy" },
  { to: "/refund-policy", label: "Refund Policy" },
  { to: "/contact-us", label: "Contact Us" },
];

export default function Footer() {
  const { config } = useStoreConfig();

  /* Only show registrations the operator has actually configured. Never render
     placeholder licence numbers as if they were real. */
  const compliance = [
    { label: "FSSAI License No", value: config.fssai },
    { label: "GSTIN", value: config.gstin },
  ].filter((item) => item.value);

  return (
    <footer className="relative mt-5 overflow-hidden bg-surface">
      {/* Soft brand glow + hairline instead of a hard divider */}
      <div
        className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-brand-green/5 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="h-px w-full bg-gradient-to-r from-transparent via-brand-green/50 to-transparent"
        aria-hidden="true"
      />

      <div className="container">
        <div className="mx-auto max-w-5xl">
          {/* Brand — compact, centred composition */}
          <div className="flex flex-col items-center pb-6 pt-8 text-center tablet:pb-7 tablet:pt-9">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <img
                src={logo}
                alt={`${config.name || "Vannu"} logo`}
                className="h-9 w-9 rounded-full object-cover ring-1 ring-border"
                loading="lazy"
                decoding="async"
                width={36}
                height={36}
              />
              <span className="text-xl font-extrabold tracking-tight text-text">{config.name || "Vannu"}</span>
            </Link>

            <p className="mt-3 max-w-2xl text-balance text-[13px] leading-relaxed text-text-muted">
              Fruit powders made from ripe fruit. No added sugar, no preservatives,
              and packed with care.
            </p>

            {config.supportEmail && (
              <a
                href={`mailto:${config.supportEmail}`}
                className="mt-2 text-[13px] font-semibold text-brand hover:underline"
              >
                {config.supportEmail}
              </a>
            )}

            <SocialLinks className="mt-3 justify-center" />
          </div>

          {/* Policies — one even row that wraps gracefully on small screens */}
          <nav aria-label="Policies" className="border-t border-border py-3.5">
            <ul className="flex flex-wrap items-center justify-center gap-x-7 gap-y-2 text-[13px]">
              {POLICY_LINKS.map((link) => (
                <li key={link.to}>
                  <Link
                    to={link.to}
                    className="text-text-muted transition-colors hover:text-brand"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {/* Compliance + copyright */}
          <div className="flex flex-col items-center gap-2 border-t border-border py-3.5 text-center tablet:flex-row tablet:justify-between tablet:text-left">
            <div className="flex flex-wrap items-center justify-center gap-2 tablet:justify-start">
              {compliance.map((item) => (
                <span
                  key={item.label}
                  className="rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[10.5px] text-text-muted"
                >
                  {item.label}: <span className="font-semibold text-text">{item.value}</span>
                </span>
              ))}
              {config.address && (
                <span className="rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[10.5px] text-text-muted">
                  {config.address}
                </span>
              )}
            </div>
            <p className="text-[11px] text-text-muted">
              © {new Date().getFullYear()} {config.legalName || config.name || "Vannu"}. All rights reserved.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
