import { useEffect, useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Analytics01Icon,
  ArrowRight01Icon,
  Download01Icon,
} from "@hugeicons/core-free-icons";
import { AdminApi } from "../services/api";
import { inr } from "../utils/format";

const PERIODS = [
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "yearly", label: "Yearly" },
];

/* ISO dates from the API are IST business dates, so build them as local
   calendar dates instead of letting Date parse them as UTC. */
const fmtDay = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

const csvCell = (value) => {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const csvMoney = (n) => Number(n ?? 0).toFixed(2);

function exportCsv(report) {
  const rows = [...report.rows].reverse();
  const generated = new Date(report.generatedAt);
  const stamp = Number.isNaN(generated.getTime())
    ? new Date().toISOString().slice(0, 10)
    : generated.toISOString().slice(0, 10);

  const lines = [
    ["Vannu sales report", report.title],
    ["Window", `${report.windowLabel} (${report.from} to ${report.to})`],
    ["Generated", Number.isNaN(generated.getTime()) ? "" : generated.toLocaleString("en-IN")],
    [],
    [
      "Period",
      "Period start",
      "Period end",
      "Orders",
      "Units",
      "Gross sales (INR)",
      "Refunds (INR)",
      "Net sales (INR)",
      "Cancelled orders",
    ],
    ...rows.map((r) => [
      r.label,
      r.periodStart,
      r.periodEnd,
      r.orders,
      r.units,
      csvMoney(r.grossSales),
      csvMoney(r.refunds),
      csvMoney(r.netSales),
      r.cancelledOrders,
    ]),
    [
      "Total",
      report.from,
      report.to,
      report.totals.orders,
      report.totals.units,
      csvMoney(report.totals.grossSales),
      csvMoney(report.totals.refunds),
      csvMoney(report.totals.netSales),
      report.totals.cancelledOrders,
    ],
  ];

  const csv = "\ufeff" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `vannu-sales-${report.period}-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function Stat({ label, value, tone = "text-text" }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="text-[11px] font-bold uppercase tracking-wider text-text-muted">{label}</div>
      <div className={`mt-1.5 text-xl font-extrabold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

export default function AdminReports() {
  const [period, setPeriod] = useState("monthly");
  const [reloadKey, setReloadKey] = useState(0);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setReport(null);

    AdminApi.salesReport(period)
      .then((data) => {
        if (alive) setReport(data);
      })
      .catch((e) => {
        if (alive) setError(e.message || "Couldn't load the sales report.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [period, reloadKey]);

  /* Newest period first — the API returns the window oldest to newest. */
  const rows = useMemo(
    () => (report ? [...report.rows].reverse() : []),
    [report]
  );

  return (
    <div className="admin-page">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-text md:text-3xl">
            <HugeiconsIcon icon={Analytics01Icon} size={26} strokeWidth={2} aria-hidden="true" />
            Sales reports
          </h1>
          <p className="mt-1 text-text-muted" aria-live="polite">
            {report
              ? `${report.windowLabel} · ${fmtDay(report.from)} – ${fmtDay(report.to)}`
              : "Weekly, monthly and yearly sales performance."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => report && exportCsv(report)}
          disabled={!report || loading}
          className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-brand-green bg-brand-soft-bg px-4 py-2.5 text-sm font-bold text-brand-green transition-colors hover:bg-brand-green hover:text-white disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-brand-soft-bg disabled:hover:text-brand-green"
        >
          <HugeiconsIcon icon={Download01Icon} size={16} strokeWidth={2} aria-hidden="true" />
          Export CSV
        </button>
      </div>

      <div className="mb-5 flex flex-wrap gap-2" aria-label="Report period">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPeriod(p.id)}
            aria-pressed={period === p.id}
            className={`cursor-pointer rounded-full border px-4 py-2 text-sm font-bold transition-colors ${
              period === p.id
                ? "border-transparent bg-brand-green text-white"
                : "border-border bg-surface text-text-muted hover:border-brand hover:text-brand"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-600">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="inline-flex cursor-pointer items-center gap-1.5 font-bold underline-offset-2 hover:underline"
          >
            Try again
            <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
      )}

      {!report && loading && (
        <div className="admin-fill">
          <div className="mb-5 grid grid-cols-2 gap-3 tablet:grid-cols-3 laptop:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="h-[86px] animate-pulse rounded-2xl border border-border bg-surface-2" />
            ))}
          </div>
          <div className="admin-scroll grid place-items-center rounded-2xl border border-border text-sm text-text-muted">
            Loading report…
          </div>
        </div>
      )}

      {report && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 tablet:grid-cols-3 laptop:grid-cols-6">
            <Stat label="Gross sales" value={inr(report.totals.grossSales)} />
            <Stat
              label="Refunds"
              value={inr(report.totals.refunds)}
              tone={report.totals.refunds > 0 ? "text-amber-600" : "text-text-muted"}
            />
            <Stat
              label="Net sales"
              value={inr(report.totals.netSales)}
              tone="text-brand-green"
            />
            <Stat label="Orders" value={report.totals.orders} />
            <Stat label="Units sold" value={report.totals.units} />
            <Stat
              label="Cancelled"
              value={report.totals.cancelledOrders}
              tone={report.totals.cancelledOrders > 0 ? "text-red-600" : "text-text-muted"}
            />
          </div>

          <div
            className={`admin-scroll rounded-2xl border border-border transition-opacity ${
              loading ? "pointer-events-none opacity-60" : ""
            }`}
            aria-busy={loading}
          >
            <table className="w-full min-w-[860px] text-sm">
              <caption className="sr-only">
                {report.title} for {report.windowLabel.toLowerCase()}, newest period first
              </caption>
              <thead>
                <tr className="border-b border-border bg-surface-2 text-text-muted">
                  <th scope="col" className="px-4 py-3.5 text-left font-semibold">Period</th>
                  <th scope="col" className="px-4 py-3.5 text-right font-semibold">Orders</th>
                  <th scope="col" className="px-4 py-3.5 text-right font-semibold">Units</th>
                  <th scope="col" className="px-4 py-3.5 text-right font-semibold">Gross sales</th>
                  <th scope="col" className="px-4 py-3.5 text-right font-semibold">Refunds</th>
                  <th scope="col" className="px-4 py-3.5 text-right font-semibold">Net sales</th>
                  <th scope="col" className="px-4 py-3.5 text-right font-semibold">Cancelled</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.key}
                    className="border-b border-border last:border-0 hover:bg-surface-2/50"
                  >
                    <th scope="row" className="whitespace-nowrap px-4 py-3 text-left font-semibold text-text">
                      {r.label}
                    </th>
                    <td className="px-4 py-3 text-right tabular-nums text-text">{r.orders}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text">{r.units}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-text">{inr(r.grossSales)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${r.refunds > 0 ? "text-amber-600" : "text-text-muted"}`}>
                      {r.refunds > 0 ? inr(r.refunds) : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-text">{inr(r.netSales)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${r.cancelledOrders > 0 ? "text-red-600" : "text-text-muted"}`}>
                      {r.cancelledOrders || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-text-muted">
            Sales are grouped by Indian Standard Time. Cancelled orders are counted separately and
            excluded from sales. Refunds come from recorded payments. All amounts in INR.
          </p>
        </>
      )}
    </div>
  );
}
