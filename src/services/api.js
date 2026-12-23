/* Thin fetch wrapper for the Vannu ASP.NET API.
   - Sensitive calls can pass `encrypted: true` -> AES-256-GCM envelope (see crypto.js);
     the API replies with an encrypted envelope for those, decrypted transparently here.
   - Plain JSON is used otherwise, so Swagger "Try it out" stays compatible.
   - JWT token lives in localStorage "vannu-token" (AuthContext manages it). */

import { encryptPayload, decryptEnvelope } from "./crypto.js";

export const ENVELOPE_TYPE = "application/vnd.vannu.envelope+json";
/* Default to whatever host the SPA is browsed from (localhost, LAN IP, …) so
   phones and other PCs on the network reach the API too. VITE_API_URL overrides. */
const RAW_BASE =
  import.meta.env?.VITE_API_URL ||
  (typeof window !== "undefined" && window.location?.hostname
    ? `http://${window.location.hostname}:5201`
    : "http://localhost:5201");

export const getApiBase = () => RAW_BASE.replace(/\/$/, "");

/* ---------- image resolution ----------
   DB stores one of:
   - "/assets/….jpg"  -> bundled with the SPA (works same-origin, always available)
   - "/uploads/….jpg" -> uploaded via the Admin API (absolute URL to the API origin)
   - "https://…"      -> explicit external URL */
export const PLACEHOLDER_IMG = "/assets/Bananapowder.jpg";
export const resolveImg = (img) => {
  if (!img) return PLACEHOLDER_IMG;
  if (img.startsWith("http")) return img;
  if (img.startsWith("/uploads/")) return getApiBase() + img;
  return img;
};

/* WebP twin for the static /assets product photos (a .webp generated next to
   each .jpg in public/assets, ~40% smaller). Uploads/external images have no
   twin -> null, and callers fall back to the plain <img>. */
export const webpTwin = (img) =>
  typeof img === "string" && img.startsWith("/assets/") && /\.jpe?g$/i.test(img)
    ? img.replace(/\.jpe?g$/i, ".webp")
    : null;

/* ---------- auth token ---------- */
const TOKEN_KEY = "vannu-token";
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

/* ---------- product mapping (API row -> SPA card shape) ---------- */
export const toProduct = (r) => ({
  id: r.slug,
  slug: r.slug,
  name: r.name,
  meta: r.meta,
  tag: r.tag,
  category: r.category,
  price: r.price,
  mrp: r.mrp,
  img: resolveImg(r.image),
  image: r.image,
  stock: r.stock,
  rating: r.rating,
  reviews: r.reviewCount,
});

const storedToken = () => getToken() || "";

export async function api(path, { method = "GET", body, encrypted = false, auth = true } = {}) {
  const headers = {};
  const token = storedToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    if (method === "GET" || body === undefined) {
      res = await fetch(getApiBase() + path, { method, headers });
    } else {
      if (encrypted) {
        headers["Content-Type"] = ENVELOPE_TYPE;
        res = await fetch(getApiBase() + path, { method, headers, body: JSON.stringify(await encryptPayload(body)) });
      } else {
        headers["Content-Type"] = "application/json";
        res = await fetch(getApiBase() + path, { method, headers, body: JSON.stringify(body) });
      }
    }
  } catch {
    throw new Error("Couldn't connect to the server. Please check your connection and try again.");
  }

  const contentType = res.headers.get("content-type") || "";
  let payload = null;

  if (contentType.includes(ENVELOPE_TYPE)) {
    payload = await decryptEnvelope(await res.json());
  } else if (contentType.includes("application/json")) {
    payload = await res.json();
  }

  if (!res.ok) {
    const friendly = {
      400: payload?.message || "Invalid request. Please check your details and try again.",
      401: payload?.message || "Your session has expired. Please log in again.",
      403: payload?.message || "You don't have permission to do this.",
      404: payload?.message || "Not found.",
      409: payload?.message || "This item already exists.",
      422: payload?.message || "Please check the entered details and try again.",
      429: payload?.message || "Too many attempts — wait a moment and try again.",
      500: "The server encountered an error. Please try again later.",
      503: payload?.message || "Service temporarily unavailable. Please try again in a moment.",
    };
    throw Object.assign(new Error((friendly[res.status] ?? payload?.message) || `Something went wrong. Please try again.`), { status: res.status, details: payload });
  }
  return payload;
}

/* Convenience shorthands matching the API surface. */
export const AuthApi = {
  login: (email, password) => api("/api/auth/login", { method: "POST", body: { email, password }, encrypted: true, auth: false }),
  logout: () => api("/api/auth/logout", { method: "POST" }),
  register: (name, email, password) => api("/api/auth/register", { method: "POST", body: { name, email, password }, encrypted: true, auth: false }),
  verifyOtp: (email, code) => api("/api/auth/verify-otp", { method: "POST", body: { email, code }, encrypted: true, auth: false }),
  resendOtp: (email) => api("/api/auth/resend-otp", { method: "POST", body: { email }, encrypted: true, auth: false }),
  forgotPassword: (email) => api("/api/auth/forgot-password", { method: "POST", body: { email }, encrypted: true, auth: false }),
  resetPassword: (email, code, newPassword) => api("/api/auth/reset-password", { method: "POST", body: { email, code, newPassword }, encrypted: true, auth: false }),
  google: (idToken) => api("/api/auth/google", { method: "POST", body: { idToken }, encrypted: true, auth: false }),
  me: () => api("/api/auth/me"),
};

/* Profile editing + the address book (multiple saved delivery addresses). */
export const ProfileApi = {
  update: (name, phone) => api("/api/profile", { method: "PUT", body: { name, phone }, encrypted: true }),
  addresses: () => api("/api/profile/addresses"),
  addAddress: (a) => api("/api/profile/addresses", { method: "POST", body: a, encrypted: true }),
  updateAddress: (id, a) => api(`/api/profile/addresses/${id}`, { method: "PUT", body: a, encrypted: true }),
  setDefaultAddress: (id) => api(`/api/profile/addresses/${id}/default`, { method: "PUT" }),
  deleteAddress: (id) => api(`/api/profile/addresses/${id}`, { method: "DELETE" }),
};

export const ProductsApi = {
  list: (filter = "All") => api(`/api/products?filter=${encodeURIComponent(filter)}`, { auth: false }),
  detail: (slug) => api(`/api/products/${slug}`, { auth: false }),
  reviews: (slug) => api(`/api/products/${slug}/reviews`, { auth: false }),

  /* Verified-buyer review flow: status → optional video upload → create. */
  reviewStatus: (slug) => api(`/api/products/${slug}/reviews/mine`),
  createReview: (slug, data) => api(`/api/products/${slug}/reviews`, { method: "POST", body: data }),
  uploadReviewVideo: async (slug, file) => {
    const headers = {};
    const token = storedToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const fd = new FormData();
    fd.append("video", file);

    let res;
    try {
      res = await fetch(`${getApiBase()}/api/products/${slug}/reviews/video`, {
        method: "POST",
        headers,
        body: fd,
      });
    } catch {
      throw new Error("Couldn't connect to the server. Please check your connection and try again.");
    }

    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      throw Object.assign(
        new Error(payload?.message || `Video upload failed (${res.status})`),
        { status: res.status }
      );
    }
    return payload;
  },
};

export const OrdersApi = {
  mine: () => api("/api/orders"),
  byRef: (ref) => api(`/api/orders/${encodeURIComponent(ref)}`),
  place: (order) => api("/api/orders", { method: "POST", body: order, encrypted: true }),
  verifyPayment: (v) => api("/api/payments/razorpay/verify", { method: "POST", body: v, encrypted: true }),
  cancel: (ref) => api(`/api/orders/${encodeURIComponent(ref)}/cancel`, { method: "POST" }),
};

export const StoreApi = {
  config: () => api("/api/store/config", { auth: false }),
};

export const AdminApi = {
  stats: () => api("/api/admin/stats"),
  storeProfile: () => api("/api/admin/store-profile"),
  saveStoreProfile: (profile) =>
    api("/api/admin/store-profile", { method: "PUT", body: profile }),
  orders: () => api("/api/admin/orders"),
  salesReport: (period = "monthly") =>
    api(`/api/admin/reports/sales?period=${encodeURIComponent(period)}`),
  setOrderStatus: (ref, status) => api(`/api/admin/orders/${encodeURIComponent(ref)}/status`, { method: "PATCH", body: { status } }),
  refundOrder: (ref, amount) => api(`/api/admin/orders/${encodeURIComponent(ref)}/refund`, { method: "POST", body: { amount: amount ?? null } }),
  resendConfirmation: (ref) => api(`/api/admin/orders/${encodeURIComponent(ref)}/resend-confirmation`, { method: "POST" }),
  products: () => api("/api/admin/products"),
  createProduct: (data) => api("/api/admin/products", { method: "POST", body: data }),
  updateProduct: (slug, data) => api(`/api/admin/products/${slug}`, { method: "PUT", body: data }),
  deactivateProduct: (slug) => api(`/api/admin/products/${slug}`, { method: "DELETE" }),

  /* Multipart upload for the "choose image from your device" picker.
     Returns { url: "/uploads/xxx.jpg" }. */
  uploadImage: async (file) => {
    const headers = {};
    const token = storedToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const fd = new FormData();
    fd.append("image", file);
    const res = await fetch(getApiBase() + "/api/admin/products/image", {
      method: "POST",
      headers,
      body: fd,
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) throw new Error(payload?.message || `Image upload failed (${res.status})`);
    return payload;
  },
};
