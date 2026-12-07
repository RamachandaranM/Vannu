/* Success-page handoff: the "order placed" summary must survive a page refresh,
   and guests (no account) can't re-fetch it by ref — so we keep it in sessionStorage. */

const KEY = "vannu-last-order";

/** @param {{ orderId: string, amount: number, paymentId?: string }} order */
export function rememberOrder(order) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(order));
  } catch {
    /* storage full / disabled — refresh just falls back to the products page */
  }
}

export function recallOrder() {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o) return null;
    // Checkout stores the confirmation as { orderId, ... }; accept legacy
    // { id, ... } summaries too so a refresh never loses the order.
    if (o.orderId) return o;
    return o.id ? { ...o, orderId: o.id } : null;
  } catch {
    return null;
  }
}
