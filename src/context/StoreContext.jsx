import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { useStoreConfig } from "./StoreConfigContext";
import {
  CART_CLEARED_EVENT,
  GUEST_CART_KEY,
  cartKeyFor,
  mergeCarts,
  migrateLegacyCart,
  readCart,
  removeCart,
  writeCart,
} from "../services/cartStorage";

const StoreContext = createContext(null);

/* Shipping + GST fallbacks. The live values come from /api/store/config so the
   storefront and the server always charge the same amount. */
export const FREE_SHIP_ABOVE = 500;
export const SHIP_FLAT = 49;
export const GST_RATE = 0.05;

export function StoreProvider({ children }) {
  const { user } = useAuth();
  const { config } = useStoreConfig();

  const freeShippingOver = Number(config.freeShippingOver ?? FREE_SHIP_ABOVE);
  const shippingFlat = Number(config.shipping ?? SHIP_FLAT);
  const gstPercent = Number(config.gstRate ?? GST_RATE * 100);
  const gstRate = gstPercent / 100;
  const sellerState = config.state || "";

  /* Each account has its own basket; signed-out visitors share an anonymous
     basket. The account basket is loaded on login (the anonymous basket is
     merged in), and an explicit logout clears the active basket. Session
     expiry only switches back to the anonymous basket, leaving the account
     basket stored. */
  const scopeKey = cartKeyFor(user);
  const [cartState, setCartState] = useState(() => {
    migrateLegacyCart(scopeKey);
    return { key: scopeKey, items: readCart(scopeKey) };
  });
  const [cartOpen, setCartOpen] = useState(false);
  const scopeRef = useRef(scopeKey);

  /* Persist only the basket that is currently active. */
  useEffect(() => {
    if (cartState.items.length) writeCart(cartState.key, cartState.items);
    else removeCart(cartState.key);
  }, [cartState]);

  /* Switch baskets when the auth scope changes. Logging in carries the
     anonymous basket into the account; logging out / session expiry shows
     the anonymous one. */
  useEffect(() => {
    const prevKey = scopeRef.current;
    if (prevKey === scopeKey) return;
    scopeRef.current = scopeKey;

    const target = readCart(scopeKey);
    const carryGuest = prevKey === GUEST_CART_KEY && scopeKey !== GUEST_CART_KEY;
    if (carryGuest) removeCart(GUEST_CART_KEY);

    setCartState((current) => {
      if (current.key !== prevKey) return current;
      return {
        key: scopeKey,
        items: carryGuest ? mergeCarts(target, current.items) : target,
      };
    });
  }, [scopeKey]);

  /* An explicit logout (AuthContext) removes the stored key and fires this
     event so the UI clears immediately, even when the scope stays anonymous. */
  useEffect(() => {
    const onCleared = () => setCartState({ key: GUEST_CART_KEY, items: [] });
    window.addEventListener(CART_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(CART_CLEARED_EVENT, onCleared);
  }, []);

  const updateItems = useCallback((updater) => {
    setCartState((current) => ({ ...current, items: updater(current.items) }));
  }, []);

  const add = useCallback((product) => {
    updateItems((items) => {
      const found = items.find((l) => l.id === product.id);
      if (found) return items.map((l) => (l.id === product.id ? { ...l, qty: l.qty + 1 } : l));
      return [...items, { ...product, qty: 1 }];
    });
  }, [updateItems]);

  const remove = useCallback((id) =>
    updateItems((items) => items.filter((l) => l.id !== id)), [updateItems]);

  const setQty = useCallback((id, qty) =>
    updateItems((items) => (
      qty <= 0
        ? items.filter((l) => l.id !== id)
        : items.map((l) => (l.id === id ? { ...l, qty } : l))
    )), [updateItems]);

  const clear = useCallback(() => updateItems(() => []), [updateItems]);

  const cart = cartState.items;
  const count = useMemo(() => cart.reduce((n, l) => n + l.qty, 0), [cart]);
  const subtotal = useMemo(() => cart.reduce((n, l) => n + l.qty * l.price, 0), [cart]);
  const shipping = subtotal > freeShippingOver || subtotal === 0 ? 0 : shippingFlat;
  const total = useMemo(() => subtotal + shipping, [subtotal, shipping]);

  /* GST is included in the displayed price (Indian retail convention).
     Back it out: taxable = total / (1 + rate), tax = total - taxable.
     Same-state deliveries split tax into CGST + SGST; inter-state
     deliveries charge a single IGST. */
  const taxableAmount = useMemo(() => total / (1 + gstRate), [total, gstRate]);
  const taxAmount = useMemo(() => total - taxableAmount, [total, taxableAmount]);
  const cgst = useMemo(() => taxAmount / 2, [taxAmount]);
  const sgst = useMemo(() => taxAmount / 2, [taxAmount]);
  const igst = useMemo(() => taxAmount, [taxAmount]);

  const value = useMemo(
    () => ({
      cart, count, subtotal, shipping, total,
      taxableAmount, taxAmount, cgst, sgst, igst,
      shippingFlat, freeShippingOver, gstPercent, sellerState,
      add, remove, setQty, clear, cartOpen, setCartOpen,
    }),
    [cart, count, subtotal, shipping, total, taxableAmount, taxAmount, cgst, sgst, igst,
     shippingFlat, freeShippingOver, gstPercent, sellerState, add, remove, setQty, clear, cartOpen]
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export const useStore = () => useContext(StoreContext);
