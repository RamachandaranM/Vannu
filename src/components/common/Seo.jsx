import { useEffect } from "react";
import { DEFAULT_DESC, SITE_NAME, SITE_URL } from "../../data/seo";
import { getApiBase } from "../../services/api";

/* OG/Twitter images must be absolute. Uploaded images live on the API origin;
   bundled assets live on the SPA origin. */
const absoluteImage = (img) => {
  if (!img) return `${SITE_URL}/og-image.jpg`;
  if (/^https?:\/\//i.test(img)) return img;
  if (img.startsWith("/uploads/")) return `${getApiBase()}${img}`;
  return `${SITE_URL}${img.startsWith("/") ? "" : "/"}${img}`;
};

const setMeta = (attr, key, content) => {
  if (!content) return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
};

const setLink = (rel, href) => {
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", rel);
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
};

/**
 * Per-page <head> metadata manager for the SPA. Renders nothing —
 * it updates document.title, description, canonical, Open Graph /
 * Twitter tags and JSON-LD structured data for the current route.
 *
 * Pages own their SEO: the last-mounted page's <Seo> wins, and the
 * tags are overwritten (never duplicated) on navigation.
 */
export default function Seo({
  title,
  description = DEFAULT_DESC,
  path = "/",
  image = "/og-image.jpg",
  type = "website",
  noindex = false,
  jsonLd,
}) {
  const fullTitle = title ? `${title} | ${SITE_NAME}` : `${SITE_NAME} — Fruit Powders`;
  const ogImage = absoluteImage(image);
  const payload = jsonLd
    ? JSON.stringify(Array.isArray(jsonLd) ? { "@context": "https://schema.org", "@graph": jsonLd } : jsonLd)
    : null;

  useEffect(() => {
    document.title = fullTitle;

    const url = `${SITE_URL}${path === "/" ? "/" : path}`;

    setLink("canonical", url);
    setMeta("name", "description", description);
    setMeta("name", "robots", noindex ? "noindex, nofollow" : "index, follow");

    /* Open Graph */
    setMeta("property", "og:title", fullTitle);
    setMeta("property", "og:description", description);
    setMeta("property", "og:url", url);
    setMeta("property", "og:type", type);
    setMeta("property", "og:site_name", SITE_NAME);
    setMeta("property", "og:image", ogImage);
    setMeta("property", "og:image:alt", fullTitle);

    /* Twitter */
    setMeta("name", "twitter:card", "summary_large_image");
    setMeta("name", "twitter:title", fullTitle);
    setMeta("name", "twitter:description", description);
    setMeta("name", "twitter:image", ogImage);

    /* Structured data owned by this route */
    document.head.querySelectorAll("script[data-seo-jsonld]").forEach((n) => n.remove());
    if (payload) {
      const s = document.createElement("script");
      s.type = "application/ld+json";
      s.setAttribute("data-seo-jsonld", "");
      s.textContent = payload;
      document.head.appendChild(s);
    }
  }, [fullTitle, description, path, ogImage, type, noindex, payload]);

  return null;
}
