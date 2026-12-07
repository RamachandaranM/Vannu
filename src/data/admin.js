/* Shared admin/order UI constants.
   Order + product DATA comes from the API (see src/services/api.js). */

export const LOW_STOCK_THRESHOLD = 10;

export const PAYMENT_METHODS = ["GPay", "UPI", "PhonePe", "Card", "NetBanking"];

/* Status chip tones — shared by dashboard table + orders table */
export const STATUS_TONE = {
  Processing: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  Shipped: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300",
  Delivered: "bg-brand-soft-bg text-brand",
  Cancelled: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
};

export const ORDER_STATUSES = Object.keys(STATUS_TONE);
