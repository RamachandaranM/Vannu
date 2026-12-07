/* Regenerates public/sitemap.xml from the live catalog so admin-added
   products are included. Run after the API is reachable:
     node scripts/generate-sitemap.mjs
   Environment:
     SITE_URL / VITE_SITE_URL  canonical origin (default https://vannu.in)
     API_URL                   API origin (default http://localhost:5201)
   If the API is unreachable the script keeps the known catalog slugs so a
   build never produces an empty sitemap. */
import { writeFileSync } from "node:fs";

const SITE = (process.env.SITE_URL || process.env.VITE_SITE_URL || "https://vannu.in")
  .replace(/\/+$/, "");
const API = (process.env.API_URL || "http://localhost:5201").replace(/\/+$/, "");
const today = new Date().toISOString().slice(0, 10);

const STATIC_PAGES = [
  { path: "/", changefreq: "weekly", priority: "1.0" },
  { path: "/products", changefreq: "weekly", priority: "0.9" },
  { path: "/ourprocess", changefreq: "monthly", priority: "0.7" },
  { path: "/reviews", changefreq: "weekly", priority: "0.6" },
  { path: "/contact-us", changefreq: "yearly", priority: "0.5" },
  { path: "/privacy-policy", changefreq: "yearly", priority: "0.3" },
  { path: "/terms-and-conditions", changefreq: "yearly", priority: "0.3" },
  { path: "/shipping-policy", changefreq: "yearly", priority: "0.3" },
  { path: "/refund-policy", changefreq: "yearly", priority: "0.3" },
];

const FALLBACK_SLUGS = ["banana", "sugarcane", "banana-premium", "banana-family"];

let slugs = [];
try {
  const res = await fetch(`${API}/api/products`);
  if (res.ok) {
    const products = await res.json();
    slugs = products.map((p) => p.slug).filter(Boolean);
  } else {
    console.warn(`Sitemap: API returned ${res.status}; using fallback slugs.`);
  }
} catch {
  console.warn("Sitemap: API unreachable; using fallback slugs.");
}
if (slugs.length === 0) slugs = FALLBACK_SLUGS;

const url = (path, changefreq, priority) =>
  `  <url><loc>${SITE}${path}</loc><lastmod>${today}</lastmod>` +
  (changefreq ? `<changefreq>${changefreq}</changefreq>` : "") +
  (priority ? `<priority>${priority}</priority>` : "") +
  `</url>`;

const lines = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...STATIC_PAGES.map((p) => url(p.path, p.changefreq, p.priority)),
  ...slugs.map((slug) => url(`/products/${slug}`, null, "0.8")),
  "</urlset>",
  "",
];

writeFileSync("public/sitemap.xml", lines.join("\n"), "utf8");
console.log(`Sitemap written: ${STATIC_PAGES.length + slugs.length} URLs (${SITE}).`);
