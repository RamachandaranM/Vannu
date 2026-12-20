import { useEffect, useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  ChevronDownIcon,
  DeliveryTruckIcon,
  Download04Icon,
  InvoiceIcon,
  LoaderCircleIcon,
  PackageDeliveredIcon,
  PackageProcessIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { AdminApi } from "../services/api";
import { ORDER_STATUSES, STATUS_TONE } from "../data/admin";
import { useStoreConfig } from "../context/StoreConfigContext";
import { inr } from "../utils/format";
import { downloadInvoicesPdf } from "../utils/invoicePdf";
import Invoice from "../components/admin/Invoice";
import logo from "../assets/logo.jpg";

const STATUS_ICON = {
  Processing: PackageProcessIcon,
  Shipped: DeliveryTruckIcon,
  Delivered: PackageDeliveredIcon,
  Cancelled: CancelCircleIcon,
};

/* Payment state comes from the server (Payment.Status), not the fulfilment status. */
const PAY_STATUS = {
  COD: { label: "On delivery", tone: "text-text-muted" },
  Pending: { label: "Pending", tone: "text-amber-600" },
  Paid: { label: "Paid", tone: "text-brand-green" },
  Failed: { label: "Failed", tone: "text-red-600" },
  RefundPending: { label: "Refund pending", tone: "text-amber-600" },
  PartiallyRefunded: { label: "Partially refunded", tone: "text-amber-600" },
  Refunded: { label: "Refunded", tone: "text-text-muted" },
  Unknown: { label: "Not recorded", tone: "text-text-muted" },
};

function StatusSelect({ value, onChange, label }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pick = async (s) => {
    setOpen(false);
    if (s === value) return;
    setSaving(true);
    try {
      await onChange(s);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="status-select" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        className={`status-select__trigger ${STATUS_TONE[value] ?? ""}`}
      >
        <HugeiconsIcon icon={STATUS_ICON[value] ?? PackageProcessIcon} size={14} strokeWidth={2} />
        {value}
        <HugeiconsIcon
          icon={ChevronDownIcon}
          size={12}
          strokeWidth={2}
          className={`status-select__chev${open ? " rotate" : ""}`}
        />
      </button>

      {open && (
        <ul className="status-select__menu" role="listbox">
          {ORDER_STATUSES.map((s) => (
            <li key={s}>
              <button
                type="button"
                role="option"
                aria-selected={s === value}
                disabled={saving}
                onClick={() => pick(s)}
                className={`status-select__option${s === value ? " is-active" : ""}`}
              >
                <span className={`status-select__opt-icon ${STATUS_TONE[s] ?? ""}`}>
                  <HugeiconsIcon icon={STATUS_ICON[s]} size={15} strokeWidth={2} />
                </span>
                {s}
                {s === value && (
                  <HugeiconsIcon icon={CheckmarkCircle02Icon} size={15} strokeWidth={2} className="ml-auto text-brand" />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PAY_ICON = {
  GPay: "📱", UPI: "🔗", PhonePe: "💜", Card: "💳", NetBanking: "🏦", COD: "💵",
};

function Address({ title, a }) {
  return (
    <div>
      <div className="mb-1 text-xs font-bold uppercase tracking-wider text-text-muted">{title}</div>
      <div className="text-sm leading-relaxed text-text">
        {a.line1}<br />
        {a.city}, {a.state} – {a.zip}
      </div>
    </div>
  );
}

export default function AdminOrders() {
  const { config } = useStoreConfig();
  const [rows, setRows] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [open, setOpen] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [busy, setBusy] = useState(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [downloading, setDownloading] = useState(false);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows ?? [];
    if (!q) return list;
    return list.filter((o) =>
      [o.id, o.customer, o.email, o.paymentMethod, o.status]
        .some((value) => String(value ?? "").toLowerCase().includes(q))
    );
  }, [rows, query]);

  const selectedOrders = useMemo(
    () => (rows ?? []).filter((o) => selected.has(o.id)),
    [rows, selected]
  );
  const visibleSelectedCount = useMemo(
    () => filteredRows.reduce((count, o) => count + (selected.has(o.id) ? 1 : 0), 0),
    [filteredRows, selected]
  );
  const allVisibleSelected =
    filteredRows.length > 0 && visibleSelectedCount === filteredRows.length;
  const someVisibleSelected = visibleSelectedCount > 0;

  const toggleSelected = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredRows.forEach((o) => next.delete(o.id));
      } else {
        filteredRows.forEach((o) => next.add(o.id));
      }
      return next;
    });
  };

  const downloadSelected = async () => {
    if (!selectedOrders.length || downloading) return;
    setDownloading(true);
    setError(null);
    setNotice(null);
    try {
      await downloadInvoicesPdf({ orders: selectedOrders, config, logoUrl: logo });
      setNotice(
        `Downloaded ${selectedOrders.length} invoice${selectedOrders.length === 1 ? "" : "s"} as a PDF.`
      );
    } catch (e) {
      setError(e?.message || "Couldn't create the invoice PDF. Please try again.");
    } finally {
      setDownloading(false);
    }
  };

  const reload = async () => {
    const fresh = await AdminApi.orders();
    setRows(fresh);
    return fresh;
  };

  useEffect(() => {
    let alive = true;
    AdminApi.orders()
      .then((data) => { if (alive) setRows(data); })
      .catch((e) => { if (alive) setError(e.message || "Couldn't load orders."); });
    return () => { alive = false; };
  }, []);

  /* PATCH the status; optimistically update the row, then refetch so payment
     state (e.g. RefundPending) reflects what the server actually did. */
  const setStatus = async (ref, status) => {
    if (status === "Cancelled") {
      if (!window.confirm(`Cancel order ${ref}? Items are restocked and a captured online payment starts a refund automatically.`))
        return false;
    } else if (status === "Shipped" || status === "Delivered") {
      if (!window.confirm(`Mark order ${ref} as ${status}? This is only allowed after payment is confirmed.`))
        return false;
    } else if (!window.confirm(`Move order ${ref} back to ${status}?`)) {
      return false;
    }

    const prev = rows;
    setRows((r) => r.map((o) => (o.id === ref ? { ...o, status } : o)));
    try {
      await AdminApi.setOrderStatus(ref, status);
      await reload();
      return true;
    } catch {
      setRows(prev);
      setError("Couldn't update the status — refresh and try again.");
      return false;
    }
  };

  const refundOrder = async (order) => {
    const remaining = Math.max(0, (order.total ?? 0) - (order.refundedAmount ?? 0));
    const reconcile = order.paymentStatus === "RefundPending";
    const prompt = reconcile
      ? `Check the pending refund for order ${order.id} with Razorpay and retry it if the previous attempt failed?`
      : `Refund ${inr(remaining)} for order ${order.id}?`;
    if (!window.confirm(prompt)) return;

    setBusy(`refund-${order.id}`);
    setError(null);
    setNotice(null);
    try {
      const result = await AdminApi.refundOrder(order.id);
      await reload();
      setNotice(result?.message || `Refund started for ${order.id}.`);
    } catch (e) {
      setError(e.message || "Couldn't start the refund.");
    } finally {
      setBusy(null);
    }
  };

  const resendConfirmation = async (order) => {
    setBusy(`email-${order.id}`);
    setError(null);
    setNotice(null);
    try {
      await AdminApi.resendConfirmation(order.id);
      setNotice(`Confirmation email sent for ${order.id}.`);
    } catch (e) {
      setError(e.message || "Couldn't send the confirmation email.");
    } finally {
      setBusy(null);
    }
  };

  const dismissError = () => setError(null);

  return (
    <div className="admin-page">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-text md:text-3xl">Orders</h1>
          <p className="mt-1 text-text-muted" aria-live="polite">
            {!rows
              ? "Loading…"
              : query.trim()
                ? `Showing ${filteredRows.length} of ${rows.length} orders.`
                : `${rows.length} orders total.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {selectedOrders.length > 0 && (
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              disabled={downloading}
              className="cursor-pointer text-xs font-semibold text-text-muted transition-colors hover:text-text disabled:opacity-50"
            >
              Clear selection
            </button>
          )}
          <button
            type="button"
            onClick={downloadSelected}
            disabled={!selectedOrders.length || downloading}
            className="btn btn--brand btn--sm disabled:cursor-not-allowed disabled:opacity-50"
          >
            <HugeiconsIcon
              icon={downloading ? LoaderCircleIcon : Download04Icon}
              size={15}
              strokeWidth={2}
              className={downloading ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            {downloading
              ? "Preparing PDF…"
              : selectedOrders.length > 0
                ? `Download selected (${selectedOrders.length})`
                : "Download selected"}
          </button>
        </div>
      </div>

      <div className="mb-4">
        <label htmlFor="admin-orders-search" className="sr-only">Search orders</label>
        <div className="relative max-w-sm">
          <HugeiconsIcon
            icon={Search01Icon}
            size={16}
            strokeWidth={2}
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            id="admin-orders-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search orders…"
            className="w-full rounded-xl border border-border bg-input-bg py-2.5 pl-10 pr-10 text-sm text-text outline-none transition-colors placeholder:text-text-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-surface-2 hover:text-text"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-center justify-between rounded-xl bg-red-50 px-4 py-2.5 text-sm font-medium text-red-600">
          <span>{error}</span>
          <button type="button" onClick={dismissError} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      {notice && (
        <div className="mb-4 flex items-center justify-between rounded-xl bg-brand-soft-bg px-4 py-2.5 text-sm font-medium text-brand">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      <div className="admin-scroll rounded-2xl border border-border">
        <table className="w-full min-w-[1040px] text-center text-sm">
          {/* Balanced proportions: content-driven auto layout lets the trailing
              column absorb all the surplus screen width, which reads as a giant
              blank gap between "Status" and "Invoice" */}
          <colgroup>
            <col className="w-[5%]" />
            <col className="w-[11%]" />
            <col className="w-[20%]" />
            <col className="w-[12%]" />
            <col className="w-[12%]" />
            <col className="w-[10%]" />
            <col className="w-[17%]" />
            <col className="w-[13%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-surface-2 text-text-muted">
              <th className="px-4 py-3.5 font-semibold">
                <input
                  ref={(el) => {
                    if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected;
                  }}
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  disabled={filteredRows.length === 0}
                  aria-label={allVisibleSelected ? "Deselect all visible orders" : "Select all visible orders"}
                  className="h-4 w-4 cursor-pointer accent-brand disabled:cursor-not-allowed disabled:opacity-40"
                />
              </th>
              <th className="px-4 py-3.5 font-semibold">Order ID</th>
              <th className="px-4 py-3.5 font-semibold">Customer</th>
              <th className="px-4 py-3.5 font-semibold">Date</th>
              <th className="px-4 py-3.5 font-semibold">Payment</th>
              <th className="px-4 py-3.5 font-semibold">Total</th>
              <th className="px-4 py-3.5 font-semibold">Status</th>
              <th className="px-4 py-3.5 font-semibold">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((o) => {
              const expanded = open === o.id;
              return [
                <tr
                  key={o.id}
                  onClick={() => setOpen(expanded ? null : o.id)}
                  className="cursor-pointer border-b border-border hover:bg-surface-2/50"
                >
                  <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(o.id)}
                      onChange={() => toggleSelected(o.id)}
                      aria-label={`Select order ${o.id} for invoice download`}
                      className="h-4 w-4 cursor-pointer accent-brand"
                    />
                  </td>
                  <td className="px-4 py-3.5 font-semibold text-text">{o.id}</td>
                  <td className="px-4 py-3.5">
                    <div className="font-semibold text-text">{o.customer}</div>
                    <div className="text-xs text-text-muted">{o.email}</div>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap text-text-muted">
                    {new Date(o.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-bold text-text">
                      <span aria-hidden="true">{PAY_ICON[o.paymentMethod] ?? "💰"}</span>
                      {o.paymentMethod}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 font-semibold text-text">{inr(o.total)}</td>
                  <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                    <StatusSelect
                      value={o.status}
                      onChange={(s) => setStatus(o.id, s)}
                      label={`Status for order ${o.id}`}
                    />
                  </td>
                  <td className="px-4 py-3.5">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setInvoice(o); }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text transition-colors hover:border-brand hover:text-brand"
                      title="View invoice"
                    >
                      <HugeiconsIcon icon={InvoiceIcon} size={14} strokeWidth={2} aria-hidden="true" />
                      Invoice
                    </button>
                  </td>
                </tr>,

                expanded && (
                  <tr key={`${o.id}-detail`} className="border-b border-border bg-surface-2/40">
                    <td colSpan={8} className="px-6 py-5 text-left">
                      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                        {/* Items */}
                        <div>
                          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-text-muted">Items</div>
                          <ul className="space-y-1.5">
                            {o.items.map((it) => (
                              <li key={`${o.id}-${it.id}`} className="flex justify-between gap-4 text-sm">
                                <span className="text-text">{it.name} <span className="text-text-muted">× {it.qty}</span></span>
                                <span className="font-semibold text-text">{inr((it.price ?? 0) * it.qty)}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-3 border-t border-border pt-2 text-sm">
                            <span className="text-text-muted">Total: </span>
                            <span className="font-extrabold text-text">{inr(o.total)}</span>
                          </div>
                        </div>

                        {/* Payment */}
                        <div>
                          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-text-muted">Payment</div>
                          <div className="space-y-1.5 text-sm">
                            <div className="flex justify-between">
                              <span className="text-text-muted">Method</span>
                              <span className="font-semibold text-text">{PAY_ICON[o.paymentMethod] ?? "💰"} {o.paymentMethod}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-text-muted">Payment ID</span>
                              <span className="font-mono text-xs text-text">{o.paymentId ?? "—"}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-text-muted">Status</span>
                              <span className={`font-bold ${(PAY_STATUS[o.paymentStatus] ?? {}).tone ?? "text-text"}`}>
                                {(PAY_STATUS[o.paymentStatus] ?? {}).label ?? o.paymentStatus ?? "—"}
                              </span>
                            </div>
                            {!!o.refundedAmount && (
                              <div className="flex justify-between">
                                <span className="text-text-muted">Refunded</span>
                                <span className="font-semibold text-text">{inr(o.refundedAmount)}</span>
                              </div>
                            )}
                          </div>

                          <div className="mt-3 flex flex-wrap gap-2">
                            {["Paid", "PartiallyRefunded"].includes(o.paymentStatus) && (
                              <button
                                type="button"
                                disabled={busy === `refund-${o.id}`}
                                onClick={() => refundOrder(o)}
                                className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                              >
                                {busy === `refund-${o.id}` ? "Refunding…" : "Refund"}
                              </button>
                            )}
                            {o.paymentStatus === "RefundPending" && (
                              <button
                                type="button"
                                disabled={busy === `refund-${o.id}`}
                                onClick={() => refundOrder(o)}
                                className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                              >
                                {busy === `refund-${o.id}` ? "Checking…" : "Check / retry refund"}
                              </button>
                            )}
                            {["Paid", "PartiallyRefunded"].includes(o.paymentStatus) && (
                              <button
                                type="button"
                                disabled={busy === `email-${o.id}`}
                                onClick={() => resendConfirmation(o)}
                                className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                              >
                                {busy === `email-${o.id}` ? "Sending…" : "Resend email"}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Addresses */}
                        <div className="grid grid-cols-2 gap-4">
                          <Address title="Billing" a={o.billing} />
                          <Address title="Delivery" a={o.delivery} />
                        </div>
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}

            {rows && rows.length === 0 && (
              <tr>
                <td className="px-4 py-8 text-center text-text-muted" colSpan={8}>
                  No orders yet.
                </td>
              </tr>
            )}

            {rows && rows.length > 0 && filteredRows.length === 0 && (
              <tr>
                <td className="px-4 py-8 text-center text-text-muted" colSpan={8}>
                  No orders match your search.
                </td>
              </tr>
            )}

            {!rows && !error && (
              <tr>
                <td className="px-4 py-8 text-center text-text-muted" colSpan={8}>
                  Loading orders…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {invoice && <Invoice order={invoice} onClose={() => setInvoice(null)} />}
    </div>
  );
}
