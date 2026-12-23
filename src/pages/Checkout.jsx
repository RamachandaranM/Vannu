import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Add01Icon,
  Alert01Icon,
  Building02Icon,
  ChevronDownIcon,
  CreditCardIcon,
  Home02Icon,
  InfoIcon,
  LoaderCircleIcon,
  Location02Icon,
  LockIcon,
  SmartPhone01Icon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons";
import { Button, EmptyState } from "../components/common/controls";
import Seo from "../components/common/Seo";
import { useStore } from "../context/StoreContext";
import { useStoreConfig } from "../context/StoreConfigContext";
import { useToast } from "../context/ToastContext";
import { useAuth } from "../context/AuthContext";
import { inr } from "../utils/format";
import { OrdersApi, ProfileApi } from "../services/api";
import { rememberOrder } from "../services/orderFlow";
import emptyImg from "../assets/Cart_empty.png";
import logo from "../assets/logo.jpg";

const BRAND_GREEN = "#1d8a4c";

const LABEL_ICON = { Home: Home02Icon, Office: Building02Icon, Other: Location02Icon };

/* Load the Razorpay script the first time the user actually pays,
   instead of blocking every page load with it. */
let rzpScriptPromise = null;
const loadRazorpay = () => {
  if (window.Razorpay) return Promise.resolve();
  if (!rzpScriptPromise) {
    rzpScriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = resolve;
      s.onerror = () => {
        rzpScriptPromise = null; // allow retry
        reject(new Error("Razorpay script failed to load"));
      };
      document.body.appendChild(s);
    });
  }
  return rzpScriptPromise;
};

/* Seller state and tax rate come from /api/store/config. Same-state deliveries
   show CGST + SGST; inter-state shows IGST. */

const IN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa",
  "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland",
  "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal",
];
const IN_UTS = [
  "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
];

/* Validators — errors render only after blur (touched) */
const validate = {
  name: (v) =>
    !v.trim() ? "Full name is required"
    : v.trim().length < 2 ? "Name must be at least 2 characters"
    : /\d/.test(v) ? "Name cannot contain numbers"
    : "",
  email: (v) =>
    !v.trim() ? "Email is required"
    : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? "Enter a valid email address"
    : "",
  phone: (v) => {
    const d = v.replace(/\D/g, "");
    const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
    return /^[6-9]\d{9}$/.test(ten) ? "" : "Enter a valid 10-digit mobile number (6–9)";
  },
  address: (v) => (v.trim().length < 10 ? "Address must be at least 10 characters" : ""),
  city: (v) => (!v.trim() ? "City is required" : ""),
  pincode: (v) => (/^[1-9]\d{5}$/.test(v.trim()) ? "" : "Enter a valid 6-digit PIN code"),
  state: (v) => (!v ? "Please select your state" : ""),
};

function Field({ label, error, children }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {error && (
        <span className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-red-500">
          <HugeiconsIcon icon={Alert01Icon} size={14} strokeWidth={2} aria-hidden="true" />
          {error}
        </span>
      )}
    </label>
  );
}

export default function Checkout() {
  const {
    cart, subtotal, shipping, total,
    taxableAmount, cgst, sgst, igst, taxAmount,
    shippingFlat, freeShippingOver, gstPercent, sellerState, clear,
  } = useStore();
  const { config } = useStoreConfig();
  const { isAuthed, user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  /* One key per checkout attempt: retrying after a dismissed/failed payment
     returns the same order instead of creating a second reservation. */
  const idempotencyKey = useRef(
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `checkout-${Date.now()}-${Math.random().toString(16).slice(2)}`
  );

  const [terms, setTerms] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false); // mobile accordion (collapsed by default)
  const [touched, setTouched] = useState({});
  const [form, setForm] = useState({
    name: user?.name ?? "",
    email: user?.email ?? "",
    phone: user?.phone ?? "",
    address: "",
    city: "",
    pincode: "",
    state: "",
  });

  /* Address book: pick a saved address up top or type a new one below.
     The form stays the single source of truth for the order payload. */
  const [saved, setSaved] = useState([]);   // { id, label, line1, city, state, zip, isDefault }
  const [sel, setSel] = useState("new");    // selected address id | "new"
  const [saveAddr, setSaveAddr] = useState(false);

  useEffect(() => {
    if (!isAuthed) return;
    let alive = true;
    ProfileApi.addresses()
      .then((list) => {
        if (!alive || !list?.length) return;
        setSaved(list);
        const def = list.find((a) => a.isDefault) ?? list[0];
        setSel(def.id);
        setForm((f) => ({ ...f, address: def.line1, city: def.city, pincode: def.zip, state: def.state, ...(def.phone ? { phone: def.phone } : {}) }));
      })
      .catch(() => { /* address book is optional — checkout still works */ });
    return () => { alive = false; };
  }, [isAuthed]);

  const chooseSaved = (a) => {
    setSel(a.id);
    setForm((f) => ({
      ...f,
      address: a.line1,
      city: a.city,
      pincode: a.zip,
      state: a.state,
      ...(a.phone ? { phone: a.phone } : {}), // the courier calls this number
    }));
  };
  const chooseNew = () => {
    setSel("new");
    setForm((f) => ({ ...f, address: "", city: "", pincode: "", state: "" }));
  };

  /* Best-effort persistence of a new delivery address at order time. */
  const maybeSaveAddress = async () => {
    if (!isAuthed || !saveAddr || sel !== "new") return;
    try {
      await ProfileApi.addAddress({
        label: "Home",
        line1: form.address.trim(),
        city: form.city.trim(),
        state: form.state,
        zip: form.pincode.trim(),
        phone: form.phone.replace(/\D/g, ""),
        isDefault: saved.length === 0,
      });
    } catch { /* saving the address must never block a placed order */ }
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const touch = (k) => setTouched((t) => ({ ...t, [k]: true }));
  const err = (k) => (touched[k] ? validate[k](form[k]) : "");
  const invalidClass = (k) => (err(k) ? " is-invalid" : "");

  const allValid = Object.keys(validate).every((k) => !validate[k](form[k]));
  const canPlace = allValid && terms && !isProcessing;

  const sameState = !!form.state && !!sellerState && form.state === sellerState;

  /* Shopping requires an account — visitors can browse, only members can buy. */
  if (!isAuthed) {
    return (
      <div className="container page-block">
        <Seo title="Checkout" noindex path="/checkout" />
        <EmptyState
          image={emptyImg}
          title="Login to check out"
          sub="You can browse the store without an account, but placing an order needs one."
          action={<Link className="btn btn--brand" to="/login" state={{ from: "/checkout" }}>Login to continue</Link>}
        />
      </div>
    );
  }

  if (cart.length === 0) {
    return (
      <div className="container page-block">
        <Seo title="Checkout" noindex path="/checkout" />
        <EmptyState
          image={emptyImg}
          title="Nothing to check out"
          sub="Your basket is empty — add a powder or two first."
          action={<Link className="btn btn--brand" to="/products">Shop products</Link>}
        />
      </div>
    );
  }

  const finishOrder = (order) => {
    rememberOrder(order);
    clear();
    navigate("/order-success", { state: order });
  };
  const openRazorpay = (placed) => {
    if (!window.Razorpay || !placed.razorpayOrderId) {
      setIsProcessing(false);
      notify("Payment gateway failed to load. Please try again.");
      return;
    }

    const options = {
      key: placed.razorpayKeyId,
      order_id: placed.razorpayOrderId, // binds the callback signature to our server order
      amount: placed.razorpayAmount ?? Math.round(placed.total * 100), // paise from Razorpay
      currency: placed.razorpayCurrency || "INR",
      name: config.name || "Vannu",
      description: "Natural Powders Order",
      image: logo,
      notes: { order_ref: placed.ref },
      prefill: { name: form.name, email: form.email, phone: form.phone },
      theme: { color: BRAND_GREEN },
      method: { upi: true, card: true, netbanking: true },
      modal: {
        ondismiss: () => {
          setIsProcessing(false);
          notify("Payment cancelled. You can try again.");
        },
      },
      handler: async (response) => {
        try {
          const verified = await OrdersApi.verifyPayment({
            orderRef: placed.ref,
            razorpayOrderId: response.razorpay_order_id || placed.razorpayOrderId,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          });
          await maybeSaveAddress();

          if (verified?.status === "Cancelled") {
            setIsProcessing(false);
            notify("The order was cancelled before payment completed. Any amount debited will be refunded.");
            return;
          }

          finishOrder({
            orderId: placed.ref,
            paymentId: response.razorpay_payment_id,
            amount: placed.total,
          });
          notify("Payment successful — order placed!");
        } catch (err) {
          setIsProcessing(false);
          notify(err.message || "Payment verification failed. Contact support if the amount was debited.");
        }
      },
    };

    const rzp = new window.Razorpay(options);
    rzp.on("payment.failed", (resp) => {
      setIsProcessing(false);
      notify(resp?.error?.description || "Payment failed. Please try again.");
    });
    rzp.open();
  };

  const place = async () => {
    if (!canPlace) return;
    setIsProcessing(true);

    const payload = {
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.replace(/\D/g, ""), // normalized to digits for the API
      paymentMethod: "UPI",
      deliveryLine1: form.address,
      deliveryCity: form.city,
      deliveryState: form.state,
      deliveryZip: form.pincode,
      billingLine1: form.address,
      billingCity: form.city,
      billingState: form.state,
      billingZip: form.pincode,
      items: cart.map((l) => ({ slug: l.id, qty: l.qty })),
      idempotencyKey: idempotencyKey.current,
    };

    try {
      const placed = await OrdersApi.place(payload);

      // A retry of the same submission can return an order that is already paid.
      if (placed?.alreadyPaid || placed?.paymentStatus === "Paid") {
        await maybeSaveAddress();
        finishOrder({ orderId: placed.ref, paymentId: placed.paymentId, amount: placed.total });
        notify("Payment already received — your order is confirmed.");
        return;
      }

      if (placed?.status === "Cancelled") {
        setIsProcessing(false);
        notify("This order was cancelled. Any payment debited will be refunded automatically.");
        return;
      }

      await loadRazorpay();
      openRazorpay(placed);
    } catch (err) {
      setIsProcessing(false);
      notify(err.message || "Could not place the order. Please try again.");
    }
  };

  /* GST breakdown — shared by desktop sidebar and mobile accordion */
  const breakdown = (
    <>
      <ul className="summary">
        {cart.map((l) => (
          <li key={l.id}>
            <img src={l.img} alt="" loading="lazy" decoding="async" />
            <span>{l.name} × {l.qty}</span>
            <strong>{inr(l.qty * l.price)}</strong>
          </li>
        ))}
      </ul>

      <div className="summary__row"><span>Subtotal</span><strong>{inr(subtotal)}</strong></div>
      <div className="summary__row">
        <span className="flex flex-col gap-0.5">
          Shipping
          <span className="text-xs text-text-muted">Free shipping on orders above {inr(freeShippingOver)}</span>
        </span>
        {shipping === 0 ? (
          <strong><s className="mr-1 font-normal text-text-muted">{inr(shippingFlat)}</s>FREE 🎉</strong>
        ) : (
          <strong>{inr(shipping)}</strong>
        )}
      </div>

      <div className="my-2 border-t border-border" />

      <div className="summary__row">
        <span className="flex items-center gap-1.5">
          Taxable Amount
          <span className="group relative inline-flex">
            <HugeiconsIcon
              icon={InfoIcon}
              size={15}
              strokeWidth={2}
              className="cursor-help text-text-muted"
              aria-hidden="true"
            />
            <span className="pointer-events-none absolute -top-9 left-1/2 z-10 w-max max-w-[220px] -translate-x-1/2 rounded-lg bg-btn-dark px-2.5 py-1.5 text-center text-xs font-medium text-btn-dark-text opacity-0 shadow-lg transition-opacity duration-200 group-hover:opacity-100">
              GST included as per Indian tax laws
            </span>
            <span className="sr-only">GST included as per Indian tax laws</span>
          </span>
        </span>
        <strong>{inr(taxableAmount)}</strong>
      </div>

      {gstPercent > 0 && (sameState ? (
        <>
          <div className="summary__row"><span>CGST ({gstPercent / 2}%)</span><strong>{inr(cgst)}</strong></div>
          <div className="summary__row"><span>SGST ({gstPercent / 2}%)</span><strong>{inr(sgst)}</strong></div>
        </>
      ) : (
        <div className="summary__row"><span>IGST ({gstPercent}%)</span><strong>{inr(igst)}</strong></div>
      ))}

      <div className="text-right text-[11px] text-text-muted">GST included: {inr(taxAmount)}</div>

      <div className="my-2 border-t border-border" />

      <div className="summary__row summary__row--total"><span>Grand Total</span><strong>{inr(total)}</strong></div>
    </>
  );

  const placeBtn = (
    <Button
      type="submit"
      variant="brand"
      disabled={!canPlace}
      className="w-full disabled:opacity-40"
    >
      {isProcessing ? (
        <>
          <HugeiconsIcon icon={LoaderCircleIcon} size={16} strokeWidth={2} className="animate-spin" />
          Processing payment...
        </>
      ) : (
        <>Pay {inr(total)} · Place Order</>
      )}
    </Button>
  );

  return (
    <div className="container page-block">
      <Seo title="Checkout" noindex path="/checkout" />
      <Link className="back-link" to="/products">← Back to Shopping</Link>

      <div className="checkout max-mobile:pb-32">
        <form className="checkout__form" onSubmit={(e) => { e.preventDefault(); place(); }}>
          {/* Mobile-only order summary accordion */}
          <div className="overflow-hidden rounded-2xl border border-border bg-surface mobile:hidden">
            <button
              type="button"
              onClick={() => setSummaryOpen((o) => !o)}
              className="flex w-full items-center justify-between px-5 py-4 text-left"
              aria-expanded={summaryOpen}
            >
              <span className="flex items-center gap-2.5 text-sm font-bold text-text">
                <HugeiconsIcon icon={ShoppingCart01Icon} size={18} strokeWidth={2} />
                Order Summary · {inr(total)}
              </span>
              <HugeiconsIcon
                icon={ChevronDownIcon}
                size={18}
                strokeWidth={2}
                className={`text-text-muted transition-transform duration-200 ${summaryOpen ? "rotate-180" : ""}`}
              />
            </button>
            {summaryOpen && (
              <div className="border-t border-border px-5 py-4">{breakdown}</div>
            )}
          </div>

          <section className="panel">
            <h3 className="panel__title">Contact Info</h3>
            <Field label="Email Address" error={err("email")}>
              <input
                type="email"
                placeholder="you@example.com"
                className={invalidClass("email")}
                value={form.email}
                onChange={set("email")}
                onBlur={() => touch("email")}
              />
            </Field>
          </section>

          <section className="panel">
            <h3 className="panel__title">Shipping Address</h3>

            {/* Saved addresses — one click fills the form; the fields below stay
                editable for corrections. */}
            {isAuthed && (
              <div className="mt-1 grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Delivery address">
                {saved.map((a) => {
                  const Icon = LABEL_ICON[a.label] ?? Location02Icon;
                  const active = sel === a.id;
                  return (
                    <label
                      key={a.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-2xl border-2 p-4 transition-all ${
                        active ? "border-brand-green bg-brand-soft-bg" : "border-border bg-surface hover:border-brand/40"
                      }`}
                    >
                      <input
                        type="radio"
                        name="delivery-addr"
                        className="sr-only"
                        checked={active}
                        onChange={() => chooseSaved(a)}
                      />
                      <span
                        className={`mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-full border-2 ${
                          active ? "border-brand-green" : "border-border"
                        }`}
                        aria-hidden="true"
                      >
                        {active && <span className="h-2.5 w-2.5 rounded-full bg-brand-green" />}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-sm font-bold text-text">
                          <HugeiconsIcon icon={Icon} size={15} strokeWidth={2} aria-hidden="true" />
                          {a.label}
                          {a.isDefault && (
                            <span className="rounded-full bg-brand-green px-1.5 py-0.5 text-[10px] font-bold text-white">Default</span>
                          )}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-text-muted">
                          {a.line1}, {a.city}, {a.state} — {a.zip}
                        </span>
                        {a.phone && (
                          <span className="mt-1 flex items-center gap-1 text-xs font-semibold text-text">
                            <HugeiconsIcon icon={SmartPhone01Icon} size={12} strokeWidth={2} aria-hidden="true" />
                            {a.phone.replace(/(\d{5})(\d{5})/, "$1 $2")}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed p-4 transition-all ${
                    sel === "new" ? "border-brand-green bg-brand-soft-bg" : "border-border hover:border-brand/40"
                  }`}
                >
                  <input
                    type="radio"
                    name="delivery-addr"
                    className="sr-only"
                    checked={sel === "new"}
                    onChange={chooseNew}
                  />
                  <span
                    className={`grid h-5 w-5 flex-none place-items-center rounded-full border-2 ${
                      sel === "new" ? "border-brand-green" : "border-border"
                    }`}
                    aria-hidden="true"
                  >
                    {sel === "new" && <span className="h-2.5 w-2.5 rounded-full bg-brand-green" />}
                  </span>
                  <span className="flex items-center gap-1.5 text-sm font-bold text-text">
                    <HugeiconsIcon icon={Add01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                    New address
                  </span>
                </label>
              </div>
            )}

            <Field label="Full Name" error={err("name")}>
              <input
                type="text"
                placeholder="Your full name"
                className={invalidClass("name")}
                value={form.name}
                onChange={set("name")}
                onBlur={() => touch("name")}
              />
            </Field>
            <Field label="Address (House no, Street, Area)" error={err("address")}>
              <input
                type="text"
                placeholder="12 Green Street, Anna Nagar"
                className={invalidClass("address")}
                value={form.address}
                onChange={set("address")}
                onBlur={() => touch("address")}
              />
            </Field>
            <div className="form-grid">
              <Field label="City" error={err("city")}>
                <input
                  type="text"
                  placeholder="Chennai"
                  className={invalidClass("city")}
                  value={form.city}
                  onChange={set("city")}
                  onBlur={() => touch("city")}
                />
              </Field>
              <Field label="PIN Code" error={err("pincode")}>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="600001"
                  className={invalidClass("pincode")}
                  value={form.pincode}
                  onChange={set("pincode")}
                  onBlur={() => touch("pincode")}
                />
              </Field>
            </div>
            <Field label="State" error={err("state")}>
              <select
                className={invalidClass("state")}
                value={form.state}
                onChange={set("state")}
                onBlur={() => touch("state")}
              >
                <option value="">Select your state</option>
                <optgroup label="States">
                  {IN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                </optgroup>
                <optgroup label="Union Territories">
                  {IN_UTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </optgroup>
              </select>
            </Field>
            <Field label="Phone" error={err("phone")}>
              <input
                type="tel"
                inputMode="tel"
                placeholder="98765 43210"
                className={invalidClass("phone")}
                value={form.phone}
                onChange={set("phone")}
                onBlur={() => touch("phone")}
              />
            </Field>

            {/* Typed a fresh address? Offer to keep it for next time. */}
            {isAuthed && sel === "new" && (
              <label className="check mt-4">
                <input type="checkbox" checked={saveAddr} onChange={(e) => setSaveAddr(e.target.checked)} />
                <span>Save this address to my address book for faster checkout</span>
              </label>
            )}
          </section>

          <section className="panel">
            <h3 className="panel__title">Payment</h3>
            <div className="secure-note flex items-center gap-2">
              <HugeiconsIcon icon={LockIcon} size={16} strokeWidth={2} aria-hidden="true" />
              All transactions are secure and encrypted.
            </div>

            {/* Online-only payment — COD is no longer offered. */}
            <div className="mt-4 flex items-start gap-3 rounded-2xl border-2 border-brand-green bg-brand-soft-bg p-4">
              <span
                className="mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-full border-2 border-brand-green"
                aria-hidden="true"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-brand-green" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-bold text-text">
                  <HugeiconsIcon icon={CreditCardIcon} size={17} strokeWidth={2} />
                  Online Payment
                </span>
                <span className="mt-1 block text-xs text-text-muted">UPI / GPay / Cards / Netbanking</span>
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-border bg-surface-2 px-4 py-3 text-xs text-text-muted">
              <span className="flex items-center gap-1.5 font-bold text-text">
                <HugeiconsIcon icon={LockIcon} size={14} strokeWidth={2} />
                Secured by Razorpay
              </span>
              <span aria-hidden="true">•</span> UPI <span aria-hidden="true">•</span> Cards
              <span aria-hidden="true">•</span> Netbanking
            </div>

            {/* Mandatory terms checkbox */}
            <label className="check mt-5" style={{ alignItems: "flex-start" }}>
              <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
              <span className="text-[13.5px] leading-relaxed">
                I agree to the{" "}
                <Link to="/terms-and-conditions" target="_blank" rel="noreferrer" className="link-green">Terms &amp; Conditions</Link>,{" "}
                <Link to="/shipping-policy" target="_blank" rel="noreferrer" className="link-green">Shipping Policy</Link> &amp;{" "}
                <Link to="/refund-policy" target="_blank" rel="noreferrer" className="link-green">Refund Policy</Link>
              </span>
            </label>

            {/* Place Order — sticky bottom bar on mobile */}
            <div className="mt-5 max-mobile:fixed max-mobile:inset-x-0 max-mobile:bottom-0 max-mobile:z-40 max-mobile:border-t max-mobile:border-border max-mobile:bg-surface max-mobile:p-4 max-mobile:shadow-[0_-6px_24px_rgba(0,0,0,0.10)]">
              {placeBtn}
            </div>
          </section>
        </form>

        {/* Desktop sticky summary sidebar (hidden <620px — accordion replaces it) */}
        <aside className="checkout__summary panel max-mobile:hidden">
          <h3 className="panel__title">Order Summary</h3>
          {breakdown}
          <Button variant="ghost" className="checkout__back" onClick={() => navigate("/products")}>
            Continue shopping
          </Button>
        </aside>
      </div>
    </div>
  );
}
