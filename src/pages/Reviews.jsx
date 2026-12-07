import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageHero } from "../components/common/controls";
import { ProductsApi } from "../services/api";
import Seo from "../components/common/Seo";

/* Reviews are written only by verified buyers on each product page, so this
   page aggregates whatever is actually in the database. No seeded or demo
   testimonials, and no invented rating/count. */
export default function Reviews() {
  const [rows, setRows] = useState(null); // null = loading
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;

    ProductsApi.list()
      .then(async (products) => {
        const withReviews = products.filter((p) => (p.reviewCount ?? 0) > 0);
        const groups = await Promise.all(
          withReviews.map(async (p) => {
            const reviews = await ProductsApi.reviews(p.slug).catch(() => []);
            return { product: p, reviews: Array.isArray(reviews) ? reviews : [] };
          })
        );
        if (alive) setRows(groups);
      })
      .catch((e) => {
        if (alive) setError(e.message || "Couldn't load reviews.");
      });

    return () => { alive = false; };
  }, []);

  const allReviews = (rows ?? []).flatMap((g) =>
    g.reviews.map((r) => ({ ...r, productName: g.product.name, slug: g.product.slug }))
  );
  const average = allReviews.length
    ? (allReviews.reduce((sum, r) => sum + r.stars, 0) / allReviews.length).toFixed(1)
    : null;

  return (
    <section className="reviews reviews--page">
      <Seo
        title="Customer Reviews"
        description="Read verified-buyer reviews and star ratings for Vannu fruit powders. Reviews can only be written by customers who have purchased the product."
        path="/reviews"
      />
      <div className="container">
        <PageHero
          eyebrow="Reviews"
          title="What our customers say"
          sub={
            allReviews.length
              ? `${average} average from ${allReviews.length} verified ${allReviews.length === 1 ? "buyer" : "buyers"}.`
              : "Verified-buyer reviews will appear here as customers share their feedback."
          }
        />

        {error && (
          <div className="panel p-8 text-center">
            <p className="m-0 text-text-muted">{error}</p>
          </div>
        )}

        {!error && rows === null && (
          <div className="panel p-8 text-center">
            <p className="m-0 text-text-muted">Loading reviews…</p>
          </div>
        )}

        {!error && rows !== null && allReviews.length === 0 && (
          <div className="panel p-10 text-center">
            <h2 className="m-0 text-lg font-bold text-text">No reviews yet</h2>
            <p className="mx-auto mt-2 max-w-xl text-text-muted">
              Only customers who have bought a product can review it. Once an order is
              delivered, you can rate and review it from the product page.
            </p>
            <Link className="btn btn--brand mt-5 inline-flex" to="/products">
              Browse products
            </Link>
          </div>
        )}

        {allReviews.length > 0 && (
          <div className="reviews__grid reviews__grid--3">
            {allReviews.map((r) => (
              <article className="review" key={`${r.slug}-${r.id}`}>
                <div className="review__stars">
                  {"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}
                </div>
                <p>“{r.text}”</p>
                <div className="review__who">
                  <span className="review-avatar">{(r.userName || "V")[0]}</span>
                  <div>
                    <strong>{r.userName || "Vannu customer"}</strong>
                    <div className="review__verified">
                      Verified buyer ·{" "}
                      <Link to={`/products/${r.slug}`} className="hover:underline">
                        {r.productName}
                      </Link>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
