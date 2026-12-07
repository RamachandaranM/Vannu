import { Outlet, useLocation } from "react-router-dom";
import { useEffect } from "react";
import Header from "./Header";
import Footer from "./Footer";
import CartDrawer from "../cart/CartDrawer";

export default function Layout() {
  const { pathname } = useLocation();
  const isAdmin = pathname.startsWith("/admin");

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <>
      {/* Admin routes get their own slim navbar instead of the marketing header */}
      {!isAdmin && <Header />}
      <main className="page">
        <Outlet />
      </main>
      {!isAdmin && <Footer />}
      <CartDrawer />
    </>
  );
}
