import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AuthApi, ProfileApi, clearToken, getToken, setToken as storeToken } from "../services/api";
import { CART_CLEARED_EVENT, GUEST_CART_KEY, cartKeyFor, removeCart } from "../services/cartStorage";

/* Maps the API's UserDto to the app-wide user shape.
   Role is always lowercased ("admin" | "customer") — never "Admin"/"Customer". */
/* The API keeps the default address as a plain "City, State – Zip" string.
   Stale cached sessions or odd payloads may still carry object-shaped values —
   normalize every shape here so bad data can never crash a component tree. */
const fmtAddress = (a) => {
  if (!a) return undefined;
  if (typeof a === "string") return a;
  if (typeof a === "object") {
    const parts = [a.line1, a.city, a.state, a.zip].filter(Boolean);
    if (parts.length) return parts.join(", ");
  }
  return undefined;
};

const mapUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  avatar: u.avatarUrl || undefined,
  address: fmtAddress(u.address),        // "City, State – Zip" from the default address
  provider: u.avatarUrl ? "google" : "email",
  role: String(u.role || "customer").toLowerCase() === "admin" ? "admin" : "customer",
});

const stubGuestUser = {
  id: null,
  name: "Guest",
  email: "—",
  phone: "—",
  role: "guest",
};

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem("vannu-user");
      /* mapUser() also normalizes cached users written by older builds
         (e.g. object-shaped addresses) before they reach the UI. */
      return raw ? mapUser(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  });
  const [guest, setGuest] = useState(() => localStorage.getItem("vannu-guest") === "1");

  useEffect(() => {
    if (user) localStorage.setItem("vannu-user", JSON.stringify(user));
    else localStorage.removeItem("vannu-user");
  }, [user]);

  useEffect(() => {
    if (guest) localStorage.setItem("vannu-guest", "1");
    else localStorage.removeItem("vannu-guest");
  }, [guest]);

  /* Revalidate an existing JWT once on load — expiries/logouts stay in sync.
     Only an auth failure clears the cached session; a transient network or
     server error must not silently sign the user out. */
  useEffect(() => {
    if (!getToken()) return;
    let alive = true;
    AuthApi.me()
      .then((u) => { if (alive) setUser(mapUser(u)); })
      .catch((err) => {
        if (!alive) return;
        if (err?.status === 401 || err?.status === 403) {
          clearToken();
          setUser(null);
        }
      });
    return () => { alive = false; };
  }, []);

  const adopt = useCallback((payload) => {
    // payload: { token, user }
    storeToken(payload.token);
    const mapped = mapUser(payload.user);
    setUser(mapped);
    setGuest(false);
    /* Login/register payloads don't carry the default address (UserDto.Address
       is null there) — refresh once so the profile shows it without a reload. */
    AuthApi.me().then((u) => { setUser(mapUser(u)); }).catch(() => {});
    return mapped;
  }, []);

  /* Public alias — the OTP page signs the user in with the token the verify
     endpoint returns. Kept separate from register(), which must NOT adopt:
     the register API no longer returns a session (email isn't verified yet). */
  const applySession = adopt;

  const login = useCallback(async (email, password) =>
    adopt(await AuthApi.login(email, password)), [adopt]);

  /* Registration only creates a pending account and emails a code — the OTP
     page signs the user in via applySession() once the inbox is proven. */
  const register = useCallback((name, email, password) =>
    AuthApi.register(name, email, password), []);

  /* Google sign-in: the SPA passes the raw GIS ID token; the server verifies it
     against Google. Never grants the admin role. */
  const loginWithGoogle = useCallback(async (idToken) =>
    adopt(await AuthApi.google(idToken)), [adopt]);

  const loginAsGuest = useCallback(() => {
    setUser({
      ...stubGuestUser,
      address: undefined,
    });
    setGuest(true);
  }, []);

  const logout = useCallback(() => {
    /* Logging out clears this account's basket (and any leftover guest basket)
       so the next person on this browser never inherits it. */
    removeCart(cartKeyFor(user, guest));
    removeCart(GUEST_CART_KEY);
    window.dispatchEvent(new Event(CART_CLEARED_EVENT));
    /* Revoke the JWT server-side so a copied token stops working; the request
       must go out before the local token is removed. Failure to reach the API
       still signs this browser out (the token expires in 1 day regardless). */
    AuthApi.logout().catch(() => {});
    setUser(null);
    setGuest(false);
    clearToken();
  }, [user, guest]);

  /* Profile self-service: update name/phone server-side and swap the session
     copy so every screen (header, checkout prefill, …) reflects it at once. */
  const updateProfile = useCallback(async (name, phone) => {
    const u = await ProfileApi.update(name, phone);
    setUser(mapUser(u));
    return u;
  }, []);

  /* Re-fetch /me — used after address-book changes so the default-address
     summary shown in the sidebar/checkout stays in sync. */
  const refresh = useCallback(async () => {
    try { const u = await AuthApi.me(); setUser(mapUser(u)); } catch { /* keep current */ }
  }, []);

  const value = useMemo(
    () => ({
      user, guest,
      isAuthed: !!user && !guest,
      isAdmin: !!user && user.role === "admin",
      login, register, applySession, loginWithGoogle, loginAsGuest, logout, updateProfile, refresh,
    }),
    [user, guest, login, register, applySession, loginWithGoogle, loginAsGuest, logout, updateProfile, refresh]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
