import { useEffect, useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowRight01Icon,
  Building01Icon,
  CheckmarkCircle02Icon,
  Facebook01Icon,
  FloppyDiskIcon,
  InformationCircleIcon,
  InstagramIcon,
  Invoice01Icon,
  Link01Icon,
  MailIcon,
  Store01Icon,
  YoutubeIcon,
} from "@hugeicons/core-free-icons";
import { AdminApi } from "../services/api";
import { useStoreConfig } from "../context/StoreConfigContext";
import { useToast } from "../context/ToastContext";
import Seo from "../components/common/Seo";

const EMPTY_FORM = {
  name: "",
  legalName: "",
  address: "",
  gstin: "",
  fssai: "",
  email: "",
  phone: "",
  state: "",
  gstRate: "5",
  hsnCode: "",
  storeUrl: "",
  supportEmail: "",
  instagramUrl: "",
  facebookUrl: "",
  youtubeUrl: "",
};

const inputClass =
  "w-full rounded-xl border border-border bg-input-bg px-4 py-2.5 text-sm text-text outline-none transition-colors placeholder:text-text-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-60";

const toForm = (profile) => ({
  ...EMPTY_FORM,
  ...Object.fromEntries(
    Object.keys(EMPTY_FORM).map((key) => [
      key,
      profile?.[key] == null ? EMPTY_FORM[key] : String(profile[key]),
    ])
  ),
});

const fmtSaved = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
};

function Field({ id, label, hint, required = false, children }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 flex items-center gap-1 text-sm font-semibold text-text">
        {label}
        {required && (
          <span className="text-red-500" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-text-muted">{hint}</p>}
    </div>
  );
}

function Section({ icon, title, description, children }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 tablet:p-6">
      <div className="mb-5 flex items-start gap-3">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-brand-soft-bg text-brand">
          <HugeiconsIcon icon={icon} size={20} strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-base font-extrabold text-text">{title}</h2>
          <p className="mt-0.5 text-sm leading-relaxed text-text-muted">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

export default function AdminStoreProfile() {
  const [form, setForm] = useState(EMPTY_FORM);
  const [loaded, setLoaded] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [savedAt, setSavedAt] = useState(null);
  const [savedBy, setSavedBy] = useState(null);

  const { refresh: refreshStoreConfig } = useStoreConfig();
  const { notify } = useToast();

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const profile = await AdminApi.storeProfile();
      setForm(toForm(profile));
      setLoaded(profile);
      setSavedAt(profile?.updatedAt ?? null);
      setSavedBy(profile?.updatedBy ?? null);
      setSaveError(null);
    } catch (e) {
      setLoadError(e.message || "Couldn't load the store profile.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setField = (key) => (event) => {
    let value = event.target.value;
    if (key === "gstin") value = value.toUpperCase();
    setForm((current) => ({ ...current, [key]: value }));
  };

  const dirty = useMemo(
    () => !!loaded && JSON.stringify(toForm(loaded)) !== JSON.stringify(form),
    [loaded, form]
  );

  const supportEmail = form.supportEmail.trim() || form.email.trim();
  const gstRate = Number(form.gstRate);

  const save = async (event) => {
    event?.preventDefault();
    if (saving) return;

    if (!form.name.trim()) {
      setSaveError("Store name is required.");
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const saved = await AdminApi.saveStoreProfile({
        name: form.name.trim(),
        legalName: form.legalName.trim(),
        address: form.address.trim(),
        gstin: form.gstin.trim(),
        fssai: form.fssai.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        state: form.state.trim(),
        gstRate: form.gstRate === "" ? null : gstRate,
        hsnCode: form.hsnCode.trim(),
        storeUrl: form.storeUrl.trim(),
        supportEmail: form.supportEmail.trim(),
        instagramUrl: form.instagramUrl.trim(),
        facebookUrl: form.facebookUrl.trim(),
        youtubeUrl: form.youtubeUrl.trim(),
      });

      setForm(toForm(saved));
      setLoaded(saved);
      setSavedAt(saved?.updatedAt ?? new Date().toISOString());
      setSavedBy(saved?.updatedBy ?? null);
      notify("Store profile saved.");
      await refreshStoreConfig();
    } catch (e) {
      setSaveError(e.message || "Couldn't save the store profile.");
    } finally {
      setSaving(false);
    }
  };

  const previewCompliance = [
    form.fssai.trim() && { label: "FSSAI", value: form.fssai.trim() },
    form.gstin.trim() && { label: "GSTIN", value: form.gstin.trim() },
  ].filter(Boolean);

  if (loading && !loaded) {
    return (
      <div className="admin-page">
        <Seo title="Store Profile" noindex path="/admin/store-profile" />
        <div className="mb-6">
          <div className="h-8 w-56 animate-pulse rounded-lg bg-surface-2" />
          <div className="mt-2 h-4 w-96 max-w-full animate-pulse rounded bg-surface-2" />
        </div>
        <div className="grid gap-5 laptop:grid-cols-3">
          <div className="space-y-5 laptop:col-span-2">
            <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface" />
            <div className="h-72 animate-pulse rounded-2xl border border-border bg-surface" />
          </div>
          <div className="h-80 animate-pulse rounded-2xl border border-border bg-surface" />
        </div>
      </div>
    );
  }

  if (loadError && !loaded) {
    return (
      <div className="admin-page">
        <Seo title="Store Profile" noindex path="/admin/store-profile" />
        <div className="panel p-10 text-center">
          <p className="m-0 text-text-muted">{loadError}</p>
          <button type="button" className="btn btn--brand mt-5 inline-flex" onClick={load}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-page">
      <Seo title="Store Profile" noindex path="/admin/store-profile" />

      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-text md:text-3xl">
            <HugeiconsIcon icon={Store01Icon} size={26} strokeWidth={2} aria-hidden="true" />
            Store profile
          </h1>
          <p className="mt-1 max-w-2xl text-text-muted">
            Your registered business identity. These details appear on invoices, order
            emails and the storefront footer.
          </p>
        </div>

        <button
          type="submit"
          form="store-profile-form"
          disabled={saving || !dirty}
          className="btn btn--brand inline-flex disabled:cursor-not-allowed disabled:opacity-50"
        >
          <HugeiconsIcon
            icon={FloppyDiskIcon}
            size={17}
            strokeWidth={2}
            aria-hidden="true"
          />
          {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
        </button>
      </div>

      {savedAt && (
        <p className="mb-4 flex items-center gap-1.5 text-xs text-text-muted" aria-live="polite">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} size={14} strokeWidth={2.2} aria-hidden="true" />
          Last saved {fmtSaved(savedAt)}
          {savedBy ? ` by ${savedBy}` : ""}
        </p>
      )}

      {(loadError || saveError) && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-600"
        >
          <span className="flex items-center gap-2">
            <HugeiconsIcon icon={Alert02Icon} size={16} strokeWidth={2.2} aria-hidden="true" />
            {saveError || loadError}
          </span>
          {loadError && (
            <button
              type="button"
              onClick={load}
              className="inline-flex cursor-pointer items-center gap-1.5 font-bold underline-offset-2 hover:underline"
            >
              Try again
              <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <form id="store-profile-form" onSubmit={save} className="grid items-start gap-5 laptop:grid-cols-3">
        <div className="space-y-5 laptop:col-span-2">
          <Section
            icon={Building01Icon}
            title="Business identity"
            description="The name customers see and the legal entity behind the store."
          >
            <div className="grid gap-4 tablet:grid-cols-2">
              <Field
                id="store-name"
                label="Store name"
                required
                hint="Shown in the header, footer and emails."
              >
                <input
                  id="store-name"
                  className={inputClass}
                  value={form.name}
                  onChange={setField("name")}
                  maxLength={100}
                  required
                  autoComplete="organization"
                />
              </Field>

              <Field
                id="legal-name"
                label="Legal / registered name"
                hint="Used on invoices and the copyright line."
              >
                <input
                  id="legal-name"
                  className={inputClass}
                  value={form.legalName}
                  onChange={setField("legalName")}
                  maxLength={160}
                  placeholder="e.g. Vannu Foods Private Limited"
                />
              </Field>
            </div>

            <div className="mt-4">
              <Field
                id="registered-address"
                label="Registered address"
                hint="Full business address, as it should appear on invoices."
              >
                <textarea
                  id="registered-address"
                  className={`${inputClass} min-h-[88px] resize-y leading-relaxed`}
                  value={form.address}
                  onChange={setField("address")}
                  maxLength={500}
                  rows={3}
                  placeholder={"Door No., Street\nCity, District\nState – PIN"}
                />
              </Field>
            </div>

            <div className="mt-4">
              <Field
                id="store-url"
                label="Store URL"
                hint="Full web address used for the “View your order” link in emails. Leave blank to omit the link."
              >
                <input
                  id="store-url"
                  type="url"
                  className={inputClass}
                  value={form.storeUrl}
                  onChange={setField("storeUrl")}
                  maxLength={300}
                  placeholder="https://vannu.in"
                  inputMode="url"
                />
              </Field>
            </div>
          </Section>

          <Section
            icon={Invoice01Icon}
            title="Tax & registrations"
            description="Optional. Blank fields are hidden automatically — nothing is fabricated."
          >
            <div className="grid gap-4 tablet:grid-cols-2">
              <Field
                id="gstin"
                label="GSTIN"
                hint="15-character GST number. Invoices show the tax split only when this is set."
              >
                <input
                  id="gstin"
                  className={`${inputClass} font-mono uppercase tracking-wide`}
                  value={form.gstin}
                  onChange={setField("gstin")}
                  maxLength={15}
                  placeholder="27AAPFU0939F1ZV"
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>

              <Field
                id="fssai"
                label="FSSAI licence"
                hint="14-digit FSSAI licence number."
              >
                <input
                  id="fssai"
                  className={`${inputClass} font-mono tracking-wide`}
                  value={form.fssai}
                  onChange={setField("fssai")}
                  maxLength={14}
                  inputMode="numeric"
                  placeholder="10012345678901"
                  autoComplete="off"
                />
              </Field>

              <Field
                id="seller-state"
                label="Seller state"
                hint="Used to decide CGST/SGST or IGST on invoices."
              >
                <input
                  id="seller-state"
                  className={inputClass}
                  value={form.state}
                  onChange={setField("state")}
                  maxLength={100}
                  placeholder="Tamil Nadu"
                  autoComplete="address-level1"
                />
              </Field>

              <Field
                id="hsn-code"
                label="HSN / SAC code"
                hint="4–8 digits, printed against invoice line items."
              >
                <input
                  id="hsn-code"
                  className={`${inputClass} font-mono tracking-wide`}
                  value={form.hsnCode}
                  onChange={setField("hsnCode")}
                  maxLength={10}
                  inputMode="numeric"
                  placeholder="11063010"
                  autoComplete="off"
                />
              </Field>

              <Field
                id="gst-rate"
                label="GST rate (%)"
                hint="The tax already included in catalog prices."
              >
                <input
                  id="gst-rate"
                  type="number"
                  min="0"
                  max="28"
                  step="0.01"
                  className={inputClass}
                  value={form.gstRate}
                  onChange={setField("gstRate")}
                  placeholder="5"
                  inputMode="decimal"
                />
              </Field>
            </div>
          </Section>

          <Section
            icon={MailIcon}
            title="Customer contact"
            description="How customers reach you about orders, refunds and product questions."
          >
            <div className="grid gap-4 tablet:grid-cols-2">
              <Field
                id="support-email"
                label="Support email"
                hint="Shown in the footer, invoices and order emails. Falls back to the contact email when blank."
              >
                <input
                  id="support-email"
                  type="email"
                  className={inputClass}
                  value={form.supportEmail}
                  onChange={setField("supportEmail")}
                  maxLength={254}
                  placeholder="support@vannu.in"
                  autoComplete="email"
                />
              </Field>

              <Field
                id="contact-email"
                label="Contact email"
                hint="General business contact."
              >
                <input
                  id="contact-email"
                  type="email"
                  className={inputClass}
                  value={form.email}
                  onChange={setField("email")}
                  maxLength={254}
                  placeholder="hello@vannu.in"
                  autoComplete="email"
                />
              </Field>

              <Field
                id="phone"
                label="Phone"
                hint="Customer-facing number, with country code if possible."
              >
                <input
                  id="phone"
                  type="tel"
                  className={inputClass}
                  value={form.phone}
                  onChange={setField("phone")}
                  maxLength={20}
                  placeholder="+91 98765 43210"
                  autoComplete="tel"
                />
              </Field>
            </div>
          </Section>

          <Section
            icon={Link01Icon}
            title="Social profiles"
            description="Optional links shown as icons in the storefront footer. Leave a field blank to hide that icon."
          >
            <div className="grid gap-4 tablet:grid-cols-2">
              <Field
                id="instagram-url"
                label="Instagram"
                hint="Full profile URL, e.g. https://instagram.com/vannu"
              >
                <input
                  id="instagram-url"
                  type="url"
                  className={inputClass}
                  value={form.instagramUrl}
                  onChange={setField("instagramUrl")}
                  maxLength={300}
                  placeholder="https://instagram.com/vannu"
                  inputMode="url"
                  autoComplete="off"
                />
              </Field>

              <Field
                id="facebook-url"
                label="Facebook"
                hint="Full page URL, e.g. https://facebook.com/vannu"
              >
                <input
                  id="facebook-url"
                  type="url"
                  className={inputClass}
                  value={form.facebookUrl}
                  onChange={setField("facebookUrl")}
                  maxLength={300}
                  placeholder="https://facebook.com/vannu"
                  inputMode="url"
                  autoComplete="off"
                />
              </Field>

              <Field
                id="youtube-url"
                label="YouTube"
                hint="Channel URL, e.g. https://youtube.com/@vannu"
              >
                <input
                  id="youtube-url"
                  type="url"
                  className={inputClass}
                  value={form.youtubeUrl}
                  onChange={setField("youtubeUrl")}
                  maxLength={300}
                  placeholder="https://youtube.com/@vannu"
                  inputMode="url"
                  autoComplete="off"
                />
              </Field>
            </div>
          </Section>
        </div>

        {/* What the customer sees — based only on saved/typed values.
            .admin-main is the scroll container below the topbar, so the sticky
            offset matches its 28px padding instead of adding the topbar height. */}
        <aside className="space-y-4 laptop:sticky laptop:top-7">
          <div className="rounded-2xl border border-border bg-surface p-5">
            <h2 className="text-sm font-extrabold text-text">Customer preview</h2>
            <p className="mt-1 text-xs leading-relaxed text-text-muted">
              How your identity appears on an invoice and in the footer.
            </p>

            <div className="mt-4 rounded-xl border border-dashed border-border p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-brand-soft-bg text-brand">
                  <HugeiconsIcon icon={Store01Icon} size={20} strokeWidth={1.9} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-base font-extrabold text-text">
                    {form.name.trim() || "Store name"}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-text-muted">
                    {form.legalName.trim() || "Legal name not set"}
                  </div>
                  {form.address.trim() && (
                    <div className="mt-1.5 whitespace-pre-line text-[11px] leading-snug text-text-muted">
                      {form.address.trim()}
                    </div>
                  )}
                  {previewCompliance.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {previewCompliance.map((item) => (
                        <span
                          key={item.label}
                          className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[10px] text-text-muted"
                        >
                          {item.label}: <span className="font-semibold text-text">{item.value}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-text-muted">Support</span>
                <span className="truncate font-semibold text-text">
                  {supportEmail || "Not shown"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-text-muted">Phone</span>
                <span className="truncate font-semibold text-text">
                  {form.phone.trim() || "Not shown"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-text-muted">GST rate</span>
                <span className="font-semibold text-text">
                  {Number.isFinite(gstRate) && form.gstRate !== "" ? `${gstRate}%` : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-text-muted">Social</span>
                <span className="flex items-center gap-2">
                  {[
                    { key: "instagramUrl", label: "Instagram", icon: InstagramIcon },
                    { key: "facebookUrl", label: "Facebook", icon: Facebook01Icon },
                    { key: "youtubeUrl", label: "YouTube", icon: YoutubeIcon },
                  ].map(({ key, label, icon }) => (
                    <span
                      key={key}
                      title={`${label}: ${form[key].trim() || "not set"}`}
                      className={form[key].trim() ? "text-brand" : "text-text-muted/40"}
                    >
                      <HugeiconsIcon icon={icon} size={15} strokeWidth={2} aria-hidden="true" />
                    </span>
                  ))}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-surface-2/60 p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-text">
              <HugeiconsIcon icon={InformationCircleIcon} size={17} strokeWidth={2} aria-hidden="true" />
              Good to know
            </h3>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-text-muted">
              <li>
                Blank optional fields stay hidden on the storefront, invoices and emails.
              </li>
              <li>
                GSTIN is checked for the correct 15-character format and check digit.
              </li>
              <li>
                Existing invoices are generated live from this profile — order history
                itself is never rewritten.
              </li>
              <li>
                Changes apply to new emails immediately. The footer refreshes as soon as
                you save.
              </li>
            </ul>
          </div>
        </aside>
      </form>
    </div>
  );
}
