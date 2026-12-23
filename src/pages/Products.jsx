import { useEffect, useState } from "react";
import ProductCard from "../components/common/ProductCard";
import DepthCarousel, { usePrefersReducedMotion } from "../components/common/DepthCarousel";
import { ProductsApi, toProduct } from "../services/api";
import { SITE_URL } from "../data/seo";
import Seo from "../components/common/Seo";

/* Loading placeholder shaped like the stage: one ghost card, centred. */
function SkeletonStage() {
  return (
    <div className="products__stage-skeleton" aria-hidden="true">
      <div className="card">
        <div className="card__media animate-pulse bg-surface-2" />
        <div className="card__body space-y-2">
          <div className="h-4 w-2/3 animate-pulse rounded bg-surface-2" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-surface-2" />
          <div className="h-5 w-1/3 animate-pulse rounded bg-surface-2" />
        </div>
      </div>
    </div>
  );
}

export default function Products() {
  /* Instant repeat visits: render the last catalog from sessionStorage while
     a fresh fetch refreshes it in the background (stale-while-revalidate).
     Without this, cards — and their images — wait for the API round-trip. */
  const [rows, setRows] = useState(() => {
    try {
      const cached = JSON.parse(sessionStorage.getItem("vannu-products:list") ?? "null");
      return Array.isArray(cached) && cached.length ? cached.map(toProduct) : null;
    } catch {
      return null;
    }
  }); // null = nothing cached yet, show skeleton
  const [error, setError] = useState(null);
  const reducedMotion = usePrefersReducedMotion();

  const load = (signal) =>
    ProductsApi.list()
      .then((data) => {
        if (signal.aborted) return;
        setRows(data.map(toProduct));
        setError(null);
        try { sessionStorage.setItem("vannu-products:list", JSON.stringify(data)); } catch { /* private mode */ }
      })
      .catch((e) => { if (!signal.aborted) setError(e.message || "Couldn't load products."); });

  useEffect(() => {
    const signal = new AbortController().signal;
    load(signal);
    return () => {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reload = async () => {
    setRows(null);
    setError(null);
    await load(new AbortController().signal);
  };

  return (
    <section className="products products--page">
      <Seo
        title="Shop Fruit Powders"
        description="Browse Vannu fruit powders — banana and sugarcane, available in standard, premium and family packs. Delivered across India."
        path="/products"
        jsonLd={rows && {
          "@type": "ItemList",
          itemListElement: rows.map((p, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: p.name,
            url: `${SITE_URL}/products/${p.id}`,
          })),
        }}
      />
      <div className="container">
        <div className="products__layout">
          {/* Compact editorial header above a full-width shelf: keeps the
              intro from stealing a whole side column on wide screens. */}
          <aside className="products__intro">
            <div className="products__intro-copy">
              <div className="eyebrow">Our Harvest</div>
              <h1>Nature's Best, Powdered.</h1>
            </div>
          </aside>

          <div className="products__stage">
          {error ? (
            <div className="panel p-10 text-center">
              <p className="m-0 text-text-muted">{error}</p>
              <button type="button" className="btn btn--brand mt-5 inline-flex" onClick={reload}>
                Try again
              </button>
            </div>
          ) : !rows ? (
            <SkeletonStage />
          ) : rows.length === 0 ? (
            <div className="panel p-10 text-center">
              <p className="m-0 text-text-muted">No products yet — check back soon.</p>
            </div>
          ) : reducedMotion ? (
            <div className="products__grid">
              {rows.map((p) => <ProductCard key={p.id} p={p} />)}
            </div>
          ) : (
            /* 3D depth carousel — centre card full size, side cards recede,
               scale down, fade and blur; drag / wheel / arrows / dots to move. */
            <DepthCarousel
              items={rows}
              itemKey={(p) => p.id}
              ariaLabel="Vannu product showcase"
              renderItem={(p, isActive) => (
                <ProductCard p={p} interactive={isActive} />
              )}
            />
          )}
          </div>
        </div>
      </div>
    </section>
  );
}
