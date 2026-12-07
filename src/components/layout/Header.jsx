import { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  CrownIcon,
  Moon02Icon,
  Sun03Icon,
  Menu01Icon,
  Cancel01Icon,
} from "@hugeicons/core-free-icons";
import { useTheme } from "../../context/ThemeContext";
import { useStore } from "../../context/StoreContext";
import { useAuth } from "../../context/AuthContext";
import logo from "../../assets/logo.jpg";

const LINKS = [
  { label: "Home", to: "/" },
  { label: "Products", to: "/products" },
  { label: "Our Process", to: "/ourprocess" },
  { label: "Reviews", to: "/reviews" },
];

function ProfileGlyph({ loggedIn }) {
  return (
    <svg className="h-[22px] w-[22px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="7.8" r="4.2" />
      <path d="M12 13.6c-4.2 0-7.6 2.6-8.7 6.3-.2.7.3 1.4 1 1.4h15.4c.7 0 1.2-.7 1-1.4-1.1-3.7-4.5-6.3-8.7-6.3z" />
      {loggedIn && <circle className="fill-brand-green stroke-surface stroke-[1.6]" cx="18.9" cy="5.1" r="3.2" />}
    </svg>
  );
}

function CartGlyph() {
  return (
    <svg
      className="h-[23px] w-[23px] text-text"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9.5" cy="20" r="1.4" />
      <circle cx="18" cy="20" r="1.4" />
      <path d="M2.5 3.5h2.3l2.5 11.6a1.9 1.9 0 0 0 1.9 1.5h8.4a1.9 1.9 0 0 0 1.9-1.5l1.9-7.6H6.1" />
    </svg>
  );
}

export default function Header() {
  const { theme, toggle } = useTheme();
  const { count, setCartOpen } = useStore();
  const { isAuthed, guest, user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-border bg-header-bg backdrop-blur-[14px]">
      <div className="container flex h-[68px] items-center justify-between gap-4 max-mobile:h-[60px] max-mobile:gap-2">
        <Link
          to="/"
          onClick={() => setOpen(false)}
          className="flex items-center gap-2.5 max-mobile:gap-2 text-[23px] font-extrabold max-mobile:text-[18px]"
        >
          <img src={logo} alt="Vannu logo" className="h-[34px] w-[34px] max-mobile:h-[30px] max-mobile:w-[30px] rounded-full object-cover" />
          Vannu
        </Link>

        <nav aria-label="Primary" className="flex items-center gap-7 text-base font-medium text-text-muted max-tablet:hidden">
          {LINKS.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === "/"}
              className={({ isActive }) =>
                `relative py-1 transition-colors hover:text-text ${
                  isActive
                    ? "text-text after:absolute after:inset-x-0 after:-bottom-1.5 after:h-0.5 after:rounded-full after:bg-brand-green"
                    : ""
                }`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-3 max-mobile:gap-2">
          <button
            onClick={toggle}
            aria-label="Toggle theme"
            title="Toggle light / dark"
            className="grid h-9 w-11 max-mobile:w-10 cursor-pointer place-items-center rounded-full border border-border bg-surface-2 text-text transition-colors hover:border-brand"
          >
            <HugeiconsIcon
              icon={theme === "light" ? Moon02Icon : Sun03Icon}
              size={18}
              strokeWidth={2}
              aria-hidden="true"
            />
          </button>

          <button
            onClick={() => setCartOpen(true)}
            aria-label={`Basket, ${count} items`}
            className="relative grid h-9 w-11 max-mobile:w-10 cursor-pointer place-items-center rounded-full border border-border bg-surface text-text transition-colors hover:border-brand"
          >
            <CartGlyph />
            <span className="absolute -right-2 -top-2 grid h-[19px] min-w-[19px] place-items-center rounded-full bg-brand-green px-[5px] text-[11.5px] font-bold leading-none text-white max-mobile:-right-1.5 max-mobile:-top-1.5">
              {count}
            </span>
          </button>

          <button
            onClick={() => navigate(isAuthed ? "/profile" : "/login")}
            aria-label={isAuthed ? "Profile" : "Login"}
            title={isAuthed ? "My profile" : guest ? "Continue as guest" : "Login / Register"}
            className="grid h-10 w-10 max-mobile:h-9 max-mobile:w-9 cursor-pointer place-items-center overflow-hidden rounded-full border border-border bg-surface text-text transition-all hover:border-brand active:scale-95"
          >
            <ProfileGlyph loggedIn={isAuthed} />
          </button>

          {/* Admin shortcut — grouped with the icon cluster */}
          {user?.role === "admin" && (
            <button
              onClick={() => navigate("/admin")}
              aria-label="Admin console"
              className="hidden h-9 cursor-pointer items-center gap-1.5 rounded-full border border-brand/40 bg-brand-soft-bg px-3.5 text-sm font-bold text-brand transition-colors hover:bg-brand hover:text-white mobile:flex"
            >
              <HugeiconsIcon icon={CrownIcon} size={16} strokeWidth={2} aria-hidden="true" />
              Admin
            </button>
          )}

          <button
            onClick={() => setOpen((o) => !o)}
            aria-label="Menu"
            className="hidden h-9 w-11 max-mobile:w-10 cursor-pointer place-items-center rounded-full border border-border bg-surface text-text transition-colors hover:border-brand max-tablet:grid"
          >
            <HugeiconsIcon icon={open ? Cancel01Icon : Menu01Icon} size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {open && (
        <nav aria-label="Mobile" className="hidden flex-col border-t border-border bg-header-bg px-6 py-2 max-tablet:flex">
          {LINKS.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === "/"}
              onClick={() => setOpen(false)}
              className={({ isActive }) => `border-b border-border py-3 font-semibold ${isActive ? "text-brand" : ""}`}
            >
              {l.label}
            </NavLink>
          ))}
          <NavLink
            to={isAuthed ? "/profile" : "/login"}
            onClick={() => setOpen(false)}
            className={({ isActive }) => `py-3 font-semibold ${isActive ? "text-brand" : ""}`}
          >
            {isAuthed ? "My Profile" : guest ? "Guest Session" : "Login / Register"}
          </NavLink>
          {user?.role === "admin" && (
            <NavLink
              to="/admin"
              onClick={() => setOpen(false)}
              className={({ isActive }) => `py-3 font-semibold ${isActive ? "text-brand" : ""}`}
            >
              Admin
            </NavLink>
          )}
        </nav>
      )}
    </header>
  );
}
