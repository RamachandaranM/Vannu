import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Suspense, lazy, useEffect } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { LoaderCircleIcon } from "@hugeicons/core-free-icons";
import { ThemeProvider } from "./context/ThemeContext";
import { StoreConfigProvider } from "./context/StoreConfigContext";
import { StoreProvider } from "./context/StoreContext";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import Layout from "./components/layout/Layout";
import AdminRoute from "./components/admin/AdminRoute";
import AdminLayout from "./components/admin/AdminLayout";

/* Route-level code splitting — every page ships in its own chunk and loads
   on demand, keeping the initial bundle (layout + header) small. */
const Home = lazy(() => import("./pages/Home"));
const Products = lazy(() => import("./pages/Products"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const Process = lazy(() => import("./pages/Process"));
const Reviews = lazy(() => import("./pages/Reviews"));
const Profile = lazy(() => import("./pages/Profile"));
const OrderHistory = lazy(() => import("./pages/OrderHistory"));
const Checkout = lazy(() => import("./pages/Checkout"));
const OrderSuccess = lazy(() => import("./pages/OrderSuccess"));
const Auth = lazy(() => import("./pages/Auth"));
const Otp = lazy(() => import("./pages/Otp"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const NotFound = lazy(() => import("./pages/NotFound"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminProducts = lazy(() => import("./pages/AdminProducts"));
const AdminOrders = lazy(() => import("./pages/AdminOrders"));
const AdminReports = lazy(() => import("./pages/AdminReports"));
const AdminStoreProfile = lazy(() => import("./pages/AdminStoreProfile"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsAndConditions = lazy(() => import("./pages/TermsAndConditions"));
const ShippingPolicy = lazy(() => import("./pages/ShippingPolicy"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const ContactUs = lazy(() => import("./pages/ContactUs"));

/* Pages rendered without any browser scrollbar */
const NO_SCROLLBAR = ["/", "/login", "/register", "/verify-otp", "/forgot-password"];

function ScrollManager() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.body.classList.toggle("hide-scroll", NO_SCROLLBAR.includes(pathname));
  }, [pathname]);
  return null;
}

function PageLoader() {
  return (
    <div className="route-loader" role="status" aria-label="Loading page">
      <HugeiconsIcon icon={LoaderCircleIcon} size={30} strokeWidth={2} className="animate-spin text-brand" />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <StoreConfigProvider>
            <StoreProvider>
              <ToastProvider>
                <ScrollManager />
                <Suspense fallback={<PageLoader />}>
                  <Routes>
                  {/* Standalone pages — no header, no footer */}
                  <Route path="/login" element={<Auth mode="login" />} />
                  <Route path="/register" element={<Auth mode="register" />} />
                  <Route path="/verify-otp" element={<Otp />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                  <Route element={<Layout />}>
                    <Route path="/" element={<Home />} />
                    <Route path="/products" element={<Products />} />
                    <Route path="/products/:id" element={<ProductDetail />} />
                    <Route path="/ourprocess" element={<Process />} />
                    <Route path="/reviews" element={<Reviews />} />
                    <Route path="/profile" element={<Profile />} />
                    <Route path="/profile/orders" element={<OrderHistory />} />
                    <Route path="/checkout" element={<Checkout />} />
                    <Route path="/order-success" element={<OrderSuccess />} />
                    <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                    <Route path="/terms-and-conditions" element={<TermsAndConditions />} />
                    <Route path="/shipping-policy" element={<ShippingPolicy />} />
                    <Route path="/refund-policy" element={<RefundPolicy />} />
                    <Route path="/contact-us" element={<ContactUs />} />
                    <Route element={<AdminRoute />}>
                      <Route element={<AdminLayout />}>
                        <Route path="/admin" element={<AdminDashboard />} />
                        <Route path="/admin/products" element={<AdminProducts />} />
                        <Route path="/admin/orders" element={<AdminOrders />} />
                        <Route path="/admin/reports" element={<AdminReports />} />
                        <Route path="/admin/store-profile" element={<AdminStoreProfile />} />
                      </Route>
                    </Route>
                    <Route path="*" element={<NotFound />} />
                  </Route>
                </Routes>
              </Suspense>
              </ToastProvider>
            </StoreProvider>
          </StoreConfigProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
