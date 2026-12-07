/* Cart storage is scoped per account, with a separate guest basket.
   The old single "vannu-cart" key is migrated on first load so existing
   baskets are not lost when this scoping is introduced. */

export const GUEST_CART_KEY = "vannu-cart:guest";
export const LEGACY_CART_KEY = "vannu-cart";
export const CART_CLEARED_EVENT = "vannu:cart-cleared";

/* A guest session (or logged-out visitor) uses the guest basket; a signed-in
   account gets its own key so another account on the same browser never sees it. */
export const cartKeyFor = (user, isGuest = false) =>
  !isGuest && user && user.id != null
    ? `vannu-cart:user:${user.id}`
    : GUEST_CART_KEY;

export function readCart(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeCart(key, items) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch { /* storage full/blocked */ }
}

export function removeCart(key) {
  try {
    localStorage.removeItem(key);
  } catch { /* storage blocked */ }
}

/* Combines two baskets by product id (guest basket + existing account basket). */
export function mergeCarts(base, incoming) {
  const byId = new Map(base.map((line) => [line.id, { ...line }]));
  for (const line of incoming) {
    const existing = byId.get(line.id);
    if (!existing) {
      byId.set(line.id, { ...line });
      continue;
    }
    byId.set(line.id, {
      ...existing,
      qty: (existing.qty ?? 1) + (line.qty ?? 1),
    });
  }
  return [...byId.values()];
}

export function migrateLegacyCart(targetKey) {
  let raw;
  try {
    raw = localStorage.getItem(LEGACY_CART_KEY);
  } catch {
    return;
  }
  if (raw == null) return;

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length) {
      writeCart(targetKey, mergeCarts(readCart(targetKey), parsed));
    }
  } catch { /* ignore corrupt legacy data */ }

  removeCart(LEGACY_CART_KEY);
}
