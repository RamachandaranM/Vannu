import { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  DashboardSquare01Icon,
  PackageIcon,
  ReceiptTextIcon,
  Analytics01Icon,
  Store01Icon,
  SidebarLeftIcon,
  SidebarRightIcon,
  Menu01Icon,
  Cancel01Icon,
  ArrowLeft01Icon,
} from "@hugeicons/core-free-icons";
import logo from "../../assets/logo.jpg";
import Seo from "../common/Seo";
import { useAuth } from "../../context/AuthContext";

const NAV = [
  { to: "/admin", label: "Dashboard", icon: DashboardSquare01Icon, end: true },
  { to: "/admin/products", label: "Products", icon: PackageIcon, end: false },
  { to: "/admin/orders", label: "Orders", icon: ReceiptTextIcon, end: false },
  { to: "/admin/reports", label: "Reports", icon: Analytics01Icon, end: false },
  { to: "/admin/store-profile", label: "Store Profile", icon: Store01Icon, end: false },
];

export default function AdminLayout() {
  const { user } = useAuth();
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("admin-nav-collapsed") === "1"
  );
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    localStorage.setItem("admin-nav-collapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  const closeDrawer = () => setDrawer(false);

  return (
    <div className="admin-shell">
      <Seo title="Admin Console" noindex path="/admin" />
      {/* Admin navbar — all breakpoints. The marketing header/footer are
          hidden on /admin routes (see Layout) so this is the only chrome. */}
      <div className="admin-topbar">
        <button
          type="button"
          onClick={() => setDrawer(true)}
          className="admin-topbar__btn"
          aria-label="Open admin menu"
          aria-expanded={drawer}
        >
          <HugeiconsIcon icon={Menu01Icon} size={20} strokeWidth={2} />
        </button>
        <span className="admin-topbar__title">Admin Console</span>

        <Link to="/" className="admin-topbar__link">
          <HugeiconsIcon icon={ArrowLeft01Icon} size={15} strokeWidth={2.2} aria-hidden="true" />
          <span className="admin-topbar__link-text">Back to Store</span>
        </Link>
      </div>

      {/* Backdrop for drawer (mobile / tablet) */}
      {drawer && <div className="admin-backdrop" onClick={closeDrawer} aria-hidden="true" />}

      {/* Sidebar + content row */}
      <div className="admin-body">
        <aside
          className={`admin-sidebar${collapsed ? " is-collapsed" : ""}${drawer ? " is-open" : ""}`}
          aria-label="Admin"
        >
        <div className="admin-sidebar__head">
          <img src={logo} alt="Vannu logo" className="admin-sidebar__logo" />
          <div className="admin-sidebar__brand">
            <div className="text-sm font-extrabold text-text">Vannu</div>
            <div className="text-xs text-text-muted">Admin Console</div>
          </div>

          {/* Close (mobile/tablet drawer) */}
          <button
            type="button"
            onClick={closeDrawer}
            className="admin-sidebar__action admin-sidebar__action--close"
            aria-label="Close menu"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={18} strokeWidth={2} />
          </button>

          {/* Collapse toggle (desktop) */}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="admin-sidebar__action admin-sidebar__action--collapse"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <HugeiconsIcon
              icon={collapsed ? SidebarRightIcon : SidebarLeftIcon}
              size={18}
              strokeWidth={2}
            />
          </button>
        </div>

        <nav className="admin-sidebar__nav">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              onClick={closeDrawer}
              title={collapsed ? n.label : undefined}
              className={({ isActive }) =>
                `admin-sidebar__link${isActive ? " is-active" : ""}`
              }
            >
              <HugeiconsIcon icon={n.icon} size={20} strokeWidth={2} className="admin-sidebar__icon" />
              <span className="admin-sidebar__label">{n.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="admin-sidebar__foot">
          <div className="font-semibold text-text">Signed in as</div>
          <div className="mt-0.5 truncate">{user?.email || "—"}</div>
        </div>
      </aside>

        {/* Main content */}
        <main className="admin-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
