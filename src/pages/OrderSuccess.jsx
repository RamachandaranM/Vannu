import { useMemo, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  CheckmarkCircle02Icon,
  Calendar01Icon,
  InvoiceIcon,
  LoaderCircleIcon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons";
import { inr, deliveryWindow } from "../utils/format";
import { OrdersApi } from "../services/api";
import { recallOrder } from "../services/orderFlow";
import { useToast } from "../context/ToastContext";
import Invoice from "../components/admin/Invoice";
import Seo from "../components/common/Seo";

export default function OrderSuccess() {
  const location = useLocation();
  const { notify } = useToast();
  const [invoice, setInvoice] = useState(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);

  /* The placed-order summary arrives via router state; on a refresh (or a
     guest opening the page again) we recover it from sessionStorage — real
     order refs are NOT guessable resources, so there is no public GET by ref. */
  const order = useMemo(() => {
    const fromState = location.state;
    if (fromState && fromState.orderId) return fromState;
    return recallOrder();
  }, [location.state]);

  const delivery = useMemo(() => deliveryWindow(), []);

  if (!order) return <Navigate to="/products" replace />;

  const { orderId: oid, paymentId, amount } = order;

  /* The placement response only carries the summary, so fetch the full order
     (items, address, totals) before handing it to the shared invoice drawer. */
  const openInvoice = async () => {
    if (!oid || invoiceBusy) return;
    setInvoiceBusy(true);
    try {
      setInvoice(await OrdersApi.byRef(oid));
    } catch (err) {
      notify(err.message || "Couldn't load the invoice. Open it from My Orders.");
    } finally {
      setInvoiceBusy(false);
    }
  };

  return (
    <div className="container page-block">
      <Seo
        title="Order Confirmed"
        description="Thank you for your order — it has been placed successfully at Vannu."
        noindex
        path="/order-success"
      />
      <div className="mx-auto max-w-lg">
        <div className={`panel p-8 text-center md:p-12${invoice ? "" : " print-area"}`}>
          {/* Animated green checkmark */}
          <div className="order-success__check mx-auto grid h-24 w-24 place-items-center rounded-full bg-brand-green">
            <HugeiconsIcon
              icon={CheckmarkCircle02Icon}
              size={56}
              strokeWidth={1.75}
              className="text-white"
              aria-hidden="true"
            />
          </div>

          <h1 className="mt-6 text-2xl font-extrabold text-text md:text-3xl">
            Order Placed Successfully! 🎉
          </h1>
          <p className="mt-2 text-text-muted">
            Thank you for choosing Vannu. Your order is being prepared.
          </p>

          {/* Order details card */}
          <div className="mt-8 space-y-3 rounded-2xl border border-border bg-surface-2 p-5 text-left text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-text-muted">Order ID</span>
              <span className="font-bold text-text">{oid}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-text-muted">Payment ID</span>
              <span className="font-bold text-text">{paymentId ?? "—"}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-text-muted">Amount Paid</span>
              <span className="font-extrabold text-brand-green">
                {amount != null ? inr(amount) : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
              <span className="flex items-center gap-1.5 text-text-muted">
                <HugeiconsIcon icon={Calendar01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                Estimated Delivery
              </span>
              <span className="font-bold text-text">{delivery}</span>
            </div>
          </div>
          <p className="mt-2 text-left text-xs text-text-muted">
            Estimate based on 4–7 business days. Metro cities may arrive sooner; remote areas may
            take longer, and actual dates vary.
          </p>

          <p className="mt-6 text-sm text-text-muted">
            Your order is confirmed. Follow its status in{" "}
            <Link to="/profile/orders" className="link-green">My Orders</Link>.
          </p>

          {/* Actions */}
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row print:hidden">
            <button type="button" className="btn btn--dark" onClick={openInvoice} disabled={invoiceBusy}>
              <HugeiconsIcon
                icon={invoiceBusy ? LoaderCircleIcon : InvoiceIcon}
                size={17}
                strokeWidth={2}
                className={invoiceBusy ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              {invoiceBusy ? "Loading Invoice…" : "View Invoice"}
            </button>
            <Link to="/products" className="btn btn--brand">
              <HugeiconsIcon icon={ShoppingBag01Icon} size={17} strokeWidth={2} aria-hidden="true" />
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>

      {invoice && <Invoice order={invoice} onClose={() => setInvoice(null)} />}
    </div>
  );
}
