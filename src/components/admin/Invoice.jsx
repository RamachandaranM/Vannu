import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Download04Icon, LoaderCircleIcon, PrinterIcon } from "@hugeicons/core-free-icons";
import { inr } from "../../utils/format";
import { downloadInvoicesPdf } from "../../utils/invoicePdf";
import { resolveImg } from "../../services/api";
import { useStoreConfig } from "../../context/StoreConfigContext";
import logo from "../../assets/logo.jpg";

const PAY_LABEL = {
  GPay: "Google Pay (UPI)", UPI: "UPI", PhonePe: "PhonePe",
  Card: "Credit / Debit Card", NetBanking: "Net Banking", COD: "Cash on Delivery",
};

const PAY_STATUS_LABEL = {
  Pending: "Pending", Paid: "Paid", Failed: "Failed",
  RefundPending: "Refund pending", PartiallyRefunded: "Partially refunded",
  Refunded: "Refunded", COD: "Cash on delivery", Unknown: "Unknown",
};

/* Order data comes straight from the API shape (services/api.js OrderMapper):
   id, date (ISO), customer, email, phone, subtotal, shipping, codFee, total,
   items [{ id, name, qty, price }], billing/delivery { line1, city, state, zip } */
export default function Invoice({ order, onClose }) {
  const { config } = useStoreConfig();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  const download = async () => {
    if (downloading) return;
    setDownloadError("");
    setDownloading(true);
    try {
      await downloadInvoicesPdf({ orders: [order], config, logoUrl: logo });
    } catch (err) {
      setDownloadError(err?.message || "Couldn't create the PDF. Please try again.");
    } finally {
      setDownloading(false);
    }
  };

  const fmtDate = (d) =>
    new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  /* Prices are GST-inclusive. Back the tax out for the invoice summary rather
     than adding it on top of the amount the customer actually paid. */
  const gstPercent = Number(config.gstRate ?? 5);
  const showGst = !!config.gstin && gstPercent > 0;
  const total = Number(order.total ?? 0);
  const taxable = gstPercent > 0 ? total / (1 + gstPercent / 100) : total;
  const tax = total - taxable;
  const intraState = !!config.state && order.delivery?.state === config.state;
  const sellerName = config.legalName || config.name || "Vannu";

  return (
    <>
      <div className="overlay show" onClick={onClose} aria-hidden="true" />
      <aside className="drawer drawer--invoice open" role="dialog" aria-modal="true" aria-label={`Invoice for order ${order.id}`}>
        <div className="drawer__head no-print">
          <h2>Invoice — {order.id}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="drawer__close">✕</button>
        </div>

        <div className="drawer__body invoice">
          {/* Header */}
          <div className="flex items-start justify-between border-b-2 border-brand pb-5">
            <div className="flex items-center gap-3">
              <img src={logo} alt="" className="h-12 w-12 rounded-full object-cover" />
              <div>
                <div className="text-xl font-extrabold text-text">{sellerName}</div>
                <div className="text-xs text-text-muted">Fruit powders</div>
                {config.address && (
                  <div className="mt-1 max-w-[220px] text-[11px] leading-snug text-text-muted">
                    {config.address}
                  </div>
                )}
                {(config.gstin || config.fssai) && (
                  <div className="mt-1 space-y-0.5 text-[11px] text-text-muted">
                    {config.gstin && <div>GSTIN: <span className="font-semibold text-text">{config.gstin}</span></div>}
                    {config.fssai && <div>FSSAI: <span className="font-semibold text-text">{config.fssai}</span></div>}
                  </div>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-extrabold uppercase tracking-wide text-brand">Invoice</div>
              <div className="text-sm font-semibold text-text">#{order.id}</div>
              <div className="text-xs text-text-muted">{order.date ? fmtDate(order.date) : "—"}</div>
            </div>
          </div>

          {/* Meta */}
          <div className="mt-5 grid grid-cols-2 gap-6 text-sm md:grid-cols-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-text-muted">Billed To</div>
              <div className="mt-1 font-semibold text-text">{order.customer}</div>
              <div className="text-text-muted">{order.email}</div>
              <div className="text-text-muted">{order.phone}</div>
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-text-muted">Deliver To</div>
              <div className="mt-1 text-text">
                {order.delivery.line1}<br />
                {order.delivery.city}, {order.delivery.state} – {order.delivery.zip}
              </div>
              {config.state && (
                <div className="mt-2 text-xs text-text-muted">Place of supply: {order.delivery.state}</div>
              )}
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-text-muted">Payment</div>
              <div className="mt-1 font-semibold text-text">{PAY_LABEL[order.paymentMethod] ?? order.paymentMethod}</div>
              <div className="font-mono text-xs text-text-muted">{order.paymentId ?? "—"}</div>
              <div className="mt-1 text-xs font-semibold text-text">
                {PAY_STATUS_LABEL[order.paymentStatus] ?? order.paymentStatus ?? "—"}
              </div>
              {!!order.refundedAmount && (
                <div className="text-xs text-text-muted">Refunded: {inr(order.refundedAmount)}</div>
              )}
            </div>
          </div>

          {/* Items */}
          <table className="mt-6 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-wider text-text-muted">
                <th className="py-2 pr-4 font-semibold">Item</th>
                {config.hsnCode && <th className="py-2 pr-4 font-semibold">HSN/SAC</th>}
                <th className="py-2 pr-4 text-center font-semibold">Qty</th>
                <th className="py-2 pr-4 text-right font-semibold">Rate</th>
                <th className="py-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((it) => (
                <tr key={`${it.id}-${it.name}`} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 font-medium text-text">
                    <span className="flex items-center gap-2">
                      <img src={resolveImg(it.image)} alt="" loading="lazy" decoding="async" className="h-7 w-7 flex-none rounded-md border border-border object-cover" />
                      {it.name}
                    </span>
                  </td>
                  {config.hsnCode && <td className="py-2.5 pr-4 text-text-muted">{config.hsnCode}</td>}
                  <td className="py-2.5 pr-4 text-center text-text">{it.qty}</td>
                  <td className="py-2.5 pr-4 text-right text-text">{inr(it.price)}</td>
                  <td className="py-2.5 text-right font-semibold text-text">{inr((it.price ?? 0) * it.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Totals — all server-computed */}
          <div className="mt-4 flex justify-end">
            <div className="w-full max-w-xs space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-text-muted">Subtotal</span>
                <span className="font-semibold text-text">{inr(order.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Shipping</span>
                <span className="font-semibold text-text">{!order.shipping ? "Free" : inr(order.shipping)}</span>
              </div>
              {!!order.codFee && (
                <div className="flex justify-between">
                  <span className="text-text-muted">COD handling</span>
                  <span className="font-semibold text-text">{inr(order.codFee)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-2 text-base">
                <span className="font-bold text-text">Total</span>
                <span className="font-extrabold text-brand">{inr(order.total)}</span>
              </div>
            </div>
          </div>

          {showGst && (
            <div className="mt-4 flex justify-end">
              <div className="w-full max-w-xs space-y-1 rounded-xl border border-border bg-surface-2 p-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-text-muted">Taxable value (incl. GST)</span>
                  <span className="font-semibold text-text">{inr(taxable)}</span>
                </div>
                {intraState ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-text-muted">CGST ({gstPercent / 2}%)</span>
                      <span className="font-semibold text-text">{inr(tax / 2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">SGST ({gstPercent / 2}%)</span>
                      <span className="font-semibold text-text">{inr(tax / 2)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between">
                    <span className="text-text-muted">IGST ({gstPercent}%)</span>
                    <span className="font-semibold text-text">{inr(tax)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-1">
                  <span className="text-text-muted">GST included</span>
                  <span className="font-semibold text-text">{inr(tax)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Footer note */}
          <div className="mt-6 rounded-xl border border-border bg-surface-2 p-4 text-xs text-text-muted">
            <p>This is a computer-generated invoice and does not require a physical signature.</p>
            {config.supportEmail && (
              <p className="mt-1">Questions? Contact <span className="font-semibold text-text">{config.supportEmail}</span>.</p>
            )}
          </div>

          {/* Actions */}
          {downloadError && (
            <p role="alert" className="no-print mt-4 text-xs font-medium text-red-600">
              {downloadError}
            </p>
          )}
          <div className="no-print sticky bottom-0 -mx-6 mt-6 flex flex-wrap gap-3 border-t border-border bg-surface px-6 py-4">
            <button
              type="button"
              onClick={download}
              disabled={downloading}
              className="btn btn--brand min-w-[140px] flex-1 disabled:cursor-wait disabled:opacity-60"
            >
              <HugeiconsIcon
                icon={downloading ? LoaderCircleIcon : Download04Icon}
                size={16}
                strokeWidth={2}
                className={downloading ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              {downloading ? "Preparing PDF…" : "Download PDF"}
            </button>
            <button type="button" onClick={() => window.print()} className="btn btn--outline min-w-[105px] flex-1">
              <HugeiconsIcon icon={PrinterIcon} size={16} strokeWidth={2} aria-hidden="true" />
              Print
            </button>
            <button type="button" onClick={onClose} className="btn btn--outline min-w-[80px] flex-1">
              Close
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
