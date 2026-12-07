/* Central SEO config — every page's canonical URL is built from SITE_URL.
   Set VITE_SITE_URL at build time when the production domain differs. */
export const SITE_URL = (import.meta.env?.VITE_SITE_URL || "https://vannu.in").replace(/\/+$/, "");
export const SITE_NAME = "Vannu";

export const DEFAULT_DESC =
  "Vannu makes fruit powders from ripe fruit — slowly dried and stone-ground. No added sugar, no preservatives. Free shipping across India on orders above ₹500.";

/** Absolute URL for a canonical/OG/JSON-LD field. Absolute inputs pass through. */
export const absoluteUrl = (path) => {
  if (!path) return `${SITE_URL}/og-image.jpg`;
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE_URL}${path.startsWith("/") ? "" : "/"}${path}`;
};
