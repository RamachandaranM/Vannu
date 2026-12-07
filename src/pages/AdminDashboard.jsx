import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Wallet01Icon,
  ReceiptTextIcon,
  PackageIcon,
  Alert02Icon,
  ArrowRight01Icon,
  Store01Icon,
} from "@hugeicons/core-free-icons";
import { AdminApi } from "../services/api";
import { LOW_STOCK_THRESHOLD, STATUS_TONE } from "../data/admin";
import { inr } from "../utils/format";
import Seo from "../components/common/Seo";

const fmtDate = (d) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function AdminDashboard() {
  const [stats, setStats] = useState(null);
  const [products, setProducts] = useState(null);
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    Promise.all([AdminApi.stats(), AdminApi.products(), AdminApi.orders()])
      .then(([s, p, o]) => {
        if (!alive) return;
        setStats(s);
        setProducts(p);
        setOrders(o);
      })
      .catch((e) => { if (alive) setError(e.message || "Couldn't load the dashboard."); });
    return () => { alive = false; };
  }, []);

  if (error) {
    return (
      <div className="admin-page">
        <Seo title="Dashboard" noindex path="/admin" />
        <div className="panel p-10 text-center">
          <p className="m-0 text-text-muted">{error}</p>
          <button type="button" className="btn btn--brand mt-5 inline-flex" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  const lowStock = (products ?? []).filter((p) => (p.stock ?? 0) < LOW_STOCK_THRESHOLD).length;

  const cards = [
    {
      label: "Total Revenue",
      value: stats ? inr(stats.revenue) : "…",
      icon: Wallet01Icon,
    },
    {
      label: "Total Orders",
      value: stats ? stats.totalOrders : "…",
      icon: ReceiptTextIcon,
    },
    {
      label: "Active Products",
      value: stats ? stats.products : products ? products.length : "…",
      icon: PackageIcon,
    },
    {
      label: "Low Stock",
      value: products ? lowStock : "…",
      icon: Alert02Icon,
    },
  ];

  return (
    <div className="admin-page">
      <Seo title="Dashboard" noindex path="/admin" />
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-text md:text-3xl">Dashboard</h1>
          <p className="mt-1 text-text-muted">Store performance at a glance.</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link to="/admin/store-profile" className="link-green inline-flex items-center gap-1 text-sm">
            <HugeiconsIcon icon={Store01Icon} size={15} strokeWidth={2} aria-hidden="true" />
            Store profile
          </Link>
          <Link to="/admin/reports" className="link-green inline-flex items-center gap-1 text-sm">
            Sales reports
            <HugeiconsIcon icon={ArrowRight01Icon} size={15} strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 mobile:grid-cols-2 laptop:grid-cols-4">
        {cards.map((s) => (
          <div key={s.label} className="panel flex items-center gap-4 p-5">
            <span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-brand-soft-bg text-brand" aria-hidden="true">
              <HugeiconsIcon icon={s.icon} size={22} strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm text-text-muted">{s.label}</div>
              <div className="text-2xl font-extrabold text-text">{s.value}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Recent orders — the panel grows to fill the rest of the viewport */}
      <section className="admin-fill mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-text">Recent Orders</h2>
          <Link to="/admin/orders" className="link-green inline-flex items-center gap-1 text-sm">
            View all
            <HugeiconsIcon icon={ArrowRight01Icon} size={15} strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>
        <div className="admin-scroll rounded-2xl border border-border">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2 text-text-muted">
                <th className="px-4 py-3 font-semibold">Order ID</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Total</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.slice(0, 5).map((o) => (
                <tr key={o.id} className="border-b border-border last:border-0 hover:bg-surface-2/50">
                  <td className="px-4 py-3 font-semibold text-text">{o.id}</td>
                  <td className="px-4 py-3 text-text">{o.customer}</td>
                  <td className="px-4 py-3 text-text-muted">{fmtDate(o.date)}</td>
                  <td className="px-4 py-3 font-semibold text-text">{inr(o.total)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_TONE[o.status] ?? ""}`}>
                      {o.status}
                    </span>
                  </td>
                </tr>
              ))}
              {orders.length === 0 && (
                <tr>
                  <td className="px-4 py-6 text-center text-text-muted" colSpan={5}>
                    No orders yet — they'll show up here the moment customers check out.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
