import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowLeft01Icon,
  ChevronDownIcon,
  InvoiceIcon,
  PackageProcessIcon,
  DeliveryTruckIcon,
  PackageDeliveredIcon,
  CancelCircleIcon,
  ReceiptTextIcon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons";
import { ORDER_STATUSES, STATUS_TONE } from "../data/admin";
import { useAuth } from "../context/AuthContext";
import { useStore } from "../context/StoreContext";
import { useToast } from "../context/ToastContext";
import { OrdersApi, resolveImg } from "../services/api";
import { inr } from "../utils/format";
import Invoice from "../components/admin/Invoice";
import Seo from "../components/common/Seo";

const PAY_ICON = { GPay: "📱", UPI: "🔗", PhonePe: "💜", Card: "💳", NetBanking: "🏦", COD: "💵" };
const PAY_STATUS_LABEL = {
  Pending: "Payment pending",
  Paid: "Paid",
  Failed: "Payment failed",
  RefundPending: "Refund pending",
  PartiallyRefunded: "Partially refunded",
  Refunded: "Refunded",
  COD: "Cash on delivery",
  Unknown: "Payment not recorded",
};
const STATUS_ICON = {
  Processing: PackageProcessIcon,
  Shipped: DeliveryTruckIcon,
  Delivered: PackageDeliveredIcon,
  Cancelled: CancelCircleIcon,
};

const fmtDate = (d) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/* Resolve a line item to a product object for reorder (no mock lookups) */
const toCartProduct = (it) => ({
  id: it.id,
  name: it.name,
  price: it.price,
  mrp: null,
  meta: it.meta ?? "",
  img: resolveImg(it.image),
});

export default function OrderHistory() {
  const { isAuthed, guest, user } = useAuth();
  const { add, setCartOpen } = useStore();
  const { notify } = useToast();

  const [orders, setOrders] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState("All");
  const [invoice, setInvoice] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  useEffect(() => {
    if (!isAuthed) return;
    let alive = true;
    OrdersApi.mine()
      .then((data) => { if (alive) setOrders(data); })
      .catch((e) => {
        if (!alive) return;
        if (e.status === 401) return; // session expired — auth context revalidates separately
        setError(e.message || "Couldn't load your orders.");
      });
    return () => { alive = false; };
  }, [isAuthed]);

  const counts = useMemo(() => {
    const c = { All: orders?.length ?? 0 };
    orders?.forEach((o) => { c[o.status] = (c[o.status] || 0) + 1; });
    return c;
  }, [orders]);

  const rows = useMemo(() => {
    if (!orders) return [];
    return filter === "All" ? orders : orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  /* Gate rendered after all hooks so switching auth states never breaks hooks */
  if (!user && !guest) {
    return (
      <div className="container page-block">
        <Seo title="Order History" noindex path="/profile/orders" />
        <div className="gate">
          <h1>You're not signed in</h1>
          <p>Login to see your order history, invoices and reorder your favourites.</p>
          <div className="gate__cta">
            <Link className="btn btn--dark" to="/login">Login</Link>
            <Link className="btn btn--brand" to="/register">Create account</Link>
          </div>
        </div>
      </div>
    );
  }

  /* Guests ordered without an account — those orders aren't linked to a login */
  if (guest && !isAuthed) {
    return (
      <div className="container page-block">
        <Seo title="Order History" noindex path="/profile/orders" />
        <div className="gate">
          <h1>Browsing as guest</h1>
          <p>
            Orders placed as a guest aren't shown here. Create an account (or login)
            to keep a full trackable order history.
          </p>
          <div className="gate__cta">
            <Link className="btn btn--dark" to="/login">Login</Link>
            <Link className="btn btn--brand" to="/register">Create account</Link>
          </div>
        </div>
      </div>
    );
  }

  const reorder = (order) => {
    let added = 0;
    order.items.forEach((it) => {
      const p = toCartProduct(it);
      if (p && p.id) {
        for (let i = 0; i < it.qty; i++) add(p);
        added += it.qty;
      }
    });
    if (added > 0) {
      notify(`${added} ${added === 1 ? "item" : "items"} added to your basket.`);
      setCartOpen(true);
    }
  };

  const cancelOrder = async (order) => {
    const refundNote = order.paymentStatus === "Paid"
      ? " Your payment will be refunded to the original method."
      : "";
    if (!window.confirm(`Cancel order ${order.id}? Reserved stock will be released.${refundNote}`)) return;

    setCancelling(order.id);
    try {
      const result = await OrdersApi.cancel(order.id);
      setOrders((list) => list.map((o) => (
        o.id === order.id
          ? {
              ...o,
              status: "Cancelled",
              paymentStatus: result?.refundPending ? "RefundPending" : o.paymentStatus,
            }
          : o
      )));
      notify(result?.message || `Order ${order.id} cancelled.`);
    } catch (err) {
      notify(err.message || "Couldn't cancel this order. Please try again.");
    } finally {
      setCancelling(null);
    }
  };

  return (
    <div className="container page-block page-narrow">
      <Seo title="Order History" noindex path="/profile/orders" />
      <Link className="back-link" to="/profile">
        <span className="inline-flex items-center gap-1.5">
          <HugeiconsIcon icon={ArrowLeft01Icon} size={15} strokeWidth={2} aria-hidden="true" />
          Back to profile
        </span>
      </Link>

      <header className="mb-6">
        <h1 className="text-2xl font-extrabold text-text md:text-3xl">Order History</h1>
        <p className="mt-1 text-text-muted">Track, download and reorder your past orders.</p>
      </header>

      {error ? (
        <div className="panel p-10 text-center">
          <p className="m-0 text-text-muted">{error}</p>
          <button
            type="button"
            className="btn btn--brand mt-5 inline-flex"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      ) : !orders ? (
        /* Loading skeleton */
        <div className="grid gap-5" aria-hidden="true">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="panel space-y-3 p-6">
              <div className="h-5 w-40 animate-pulse rounded bg-surface-2" />
              <div className="h-4 w-64 animate-pulse rounded bg-surface-2" />
              <div className="h-4 w-24 animate-pulse rounded bg-surface-2" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* Status filter chips */}
          <div className="mb-5 flex flex-wrap gap-2">
            {["All", ...ORDER_STATUSES].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(s)}
                aria-pressed={filter === s}
                className={`cursor-pointer rounded-full px-4 py-2 text-sm font-bold transition-colors ${
                  filter === s
                    ? "bg-brand-green text-white"
                    : "border border-border bg-surface text-text-muted hover:border-brand hover:text-brand"
                }`}
              >
                {s} <span className="opacity-70">{counts[s] ?? 0}</span>
              </button>
            ))}
          </div>

          {/* Orders */}
          <div className="grid gap-5">
            {rows.map((o) => {
              const open = openId === o.id;
              return (
                <section key={o.id} className="panel">
                  {/* Header row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-brand-soft-bg text-brand">
                        <HugeiconsIcon icon={ReceiptTextIcon} size={19} strokeWidth={2} aria-hidden="true" />
                      </span>
                      <div>
                        <div className="text-base font-extrabold text-text">{o.id}</div>
                        <div className="text-xs text-text-muted">Placed on {fmtDate(o.date)}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-surface-2 px-2.5 py-1 text-xs font-bold text-text">
                        {PAY_ICON[o.paymentMethod]} {o.paymentMethod}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_TONE[o.status]}`}
                      >
                        <HugeiconsIcon icon={STATUS_ICON[o.status]} size={13} strokeWidth={2} aria-hidden="true" />
                        {o.status}
                      </span>
                    </div>
                  </div>

                  {/* Items */}
                  <ul className="mt-4 space-y-3">
                    {o.items.map((it) => (
                      <li key={`${o.id}-${it.id}`} className="flex items-center gap-3">
                        <img
                          src={resolveImg(it.image)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="h-11 w-11 flex-none rounded-xl border border-border object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <Link
                            to={`/products/${it.id}`}
                            className="text-sm font-semibold text-text transition-colors hover:text-brand"
                          >
                            {it.name}
                          </Link>
                          <div className="text-xs text-text-muted">{it.meta}</div>
                        </div>
                        <div className="text-sm text-text-muted">× {it.qty}</div>
                        <div className="text-sm font-bold text-text">{inr((it.price ?? 0) * it.qty)}</div>
                      </li>
                    ))}
                  </ul>

                  {/* Details toggle */}
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : o.id)}
                    aria-expanded={open}
                    className="mt-4 flex cursor-pointer items-center gap-1.5 text-xs font-bold text-text-muted transition-colors hover:text-brand"
                  >
                    Delivery details
                    <HugeiconsIcon
                      icon={ChevronDownIcon}
                      size={14}
                      strokeWidth={2}
                      className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  {open && (
                    <div className="mt-2 grid gap-4 rounded-2xl border border-border bg-surface-2/60 p-4 text-sm md:grid-cols-3">
                      <div>
                        <div className="mb-1 text-xs font-bold uppercase tracking-wider text-text-muted">Delivery</div>
                        <div className="text-text">{o.delivery.line1}</div>
                        <div className="text-text">{o.delivery.city}, {o.delivery.state} – {o.delivery.zip}</div>
                      </div>
                      <div>
                        <div className="mb-1 text-xs font-bold uppercase tracking-wider text-text-muted">Billing</div>
                        <div className="text-text">{o.billing.line1}</div>
                        <div className="text-text">{o.billing.city}, {o.billing.state} – {o.billing.zip}</div>
                      </div>
                      <div>
                        <div className="mb-1 text-xs font-bold uppercase tracking-wider text-text-muted">Payment</div>
                        <div className="text-text">{PAY_ICON[o.paymentMethod] ?? "💰"} {o.paymentMethod}</div>
                        <div className="text-xs font-semibold text-text">
                          {PAY_STATUS_LABEL[o.paymentStatus] ?? o.paymentStatus ?? "—"}
                        </div>
                        <div className="font-mono text-xs text-text-muted">{o.paymentId ?? "—"}</div>
                        {!!o.refundedAmount && (
                          <div className="text-xs text-text-muted">Refunded: {inr(o.refundedAmount)}</div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Footer: total + actions */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <div className="text-sm">
                      <span className="text-text-muted">Total </span>
                      <strong className="text-base text-text">{inr(o.total)}</strong>
                      <span className="text-xs text-text-muted"> · GST included</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn btn--outline btn--sm" onClick={() => setInvoice(o)}>
                        <HugeiconsIcon icon={InvoiceIcon} size={15} strokeWidth={2} aria-hidden="true" />
                        View Invoice
                      </button>
                      {o.status === "Processing" && (
                        <button
                          type="button"
                          className="btn btn--outline btn--sm"
                          disabled={cancelling === o.id}
                          onClick={() => cancelOrder(o)}
                        >
                          <HugeiconsIcon icon={CancelCircleIcon} size={15} strokeWidth={2} aria-hidden="true" />
                          {cancelling === o.id ? "Cancelling…" : "Cancel order"}
                        </button>
                      )}
                      {o.status !== "Cancelled" && (
                        <button type="button" className="btn btn--brand btn--sm" onClick={() => reorder(o)}>
                          <HugeiconsIcon icon={ShoppingCart01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                          Reorder
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              );
            })}

            {rows.length === 0 && (
              <div className="panel p-10 text-center">
                <p className="m-0 text-text-muted">No {filter.toLowerCase()} orders yet.</p>
                <Link to="/products" className="btn btn--brand mt-5 inline-flex">Shop products</Link>
              </div>
            )}
          </div>
        </>
      )}

      {invoice && <Invoice order={invoice} onClose={() => setInvoice(null)} />}
    </div>
  );
}
