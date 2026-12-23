import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useStore } from "../context/StoreContext";
import { useStoreConfig } from "../context/StoreConfigContext";
import { useToast } from "../context/ToastContext";
import { useAuth } from "../context/AuthContext";
import useRequireLogin from "../hooks/useRequireLogin";
import { Button } from "../components/common/controls";
import ProductCard from "../components/common/ProductCard";
import VideoReviewModal from "../components/common/VideoReviewModal";
import { inr } from "../utils/format";
import { ProductsApi, resolveImg, toProduct, webpTwin } from "../services/api";
import { SITE_URL, absoluteUrl } from "../data/seo";
import Seo from "../components/common/Seo";

export default function ProductDetail() {
  const { id } = useParams();
  const { add } = useStore();
  const { config } = useStoreConfig();
  const { notify } = useToast();
  const { isAuthed } = useAuth();
  const requireLogin = useRequireLogin("Login to add items to your basket.");

  const [product, setProduct] = useState(null);
  const [missing, setMissing] = useState(false);   // 404 from the API
  const [related, setRelated] = useState([]);
  const [active, setActive] = useState(0);
  const [tab, setTab] = useState("desc");

  /* Reviews — verified buyers only (text required, video optional) */
  const [reviews, setReviews] = useState([]);
  const [myStatus, setMyStatus] = useState(null);  // { purchased, review }
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewStars, setReviewStars] = useState(5);
  const [hoverStars, setHoverStars] = useState(0);
  const [reviewText, setReviewText] = useState("");
  const [videoFile, setVideoFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [watching, setWatching] = useState(null);  // video review in the modal

  useEffect(() => {
    let alive = true;
    setProduct(null);
    setMissing(false);
    setActive(0);
    setTab("desc");
    setReviews([]);
    setReviewOpen(false);
    setFormError("");

    // Core detail + one catalog pass for the related strip + the review list
    Promise.all([ProductsApi.detail(id), ProductsApi.list(), ProductsApi.reviews(id)])
      .then(([detail, all, reviewRows]) => {
        if (!alive) return;
        setProduct({
          ...detail,
          image: resolveImg(detail.image),
        });
        setRelated(all.map(toProduct).filter((p) => p.id !== id).slice(0, 4));
        setReviews(Array.isArray(reviewRows) ? reviewRows : []);
      })
      .catch((e) => {
        if (!alive) return;
        if (e.status === 404) setMissing(true);
        else notify(e.message || "Couldn't load this product.");
      });

    return () => { alive = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Can the signed-in visitor review this product? Have they already? */
  useEffect(() => {
    if (!isAuthed) { setMyStatus(null); return undefined; }
    let alive = true;
    ProductsApi.reviewStatus(id)
      .then((s) => { if (alive) setMyStatus(s); })
      .catch(() => { if (alive) setMyStatus(null); });
    return () => { alive = false; };
  }, [id, isAuthed]);

  /* Nutrition table rows — decoded from the "Label|Value" lines the API returns */
  const nutrition = useMemo(
    () => (Array.isArray(product?.nutrition) ? product.nutrition : []),
    [product]
  );

  if (missing) return <Navigate to="/not-found" replace />;

  /* Loading skeleton preserves the 2-col layout */
  if (!product) {
    return (
      <div className="container page-block">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-12">
          <div className="aspect-square animate-pulse rounded-2xl bg-surface-2" aria-hidden="true" />
          <div className="space-y-4" aria-hidden="true">
            <div className="h-9 w-3/4 animate-pulse rounded-xl bg-surface-2" />
            <div className="h-4 w-1/3 animate-pulse rounded bg-surface-2" />
            <div className="h-24 w-full animate-pulse rounded-xl bg-surface-2" />
            <div className="h-11 w-40 animate-pulse rounded-xl bg-surface-2" />
          </div>
        </div>
      </div>
    );
  }

  const { name, meta, tag, price, mrp, image, shortDesc, description, ingredients, stock } = product;
  /* Prefer the live review list so the header count/rating refresh right after
     a buyer submits a review (product.reviewCount is a load-time snapshot). */
  const reviewCount = reviews.length || (product.reviewCount ?? 0);
  const rating = reviews.length
    ? reviews.reduce((sum, r) => sum + r.stars, 0) / reviews.length
    : (product.rating ?? 0);
  const gallery = [image];
  const discount = mrp ? Math.round((1 - price / mrp) * 100) : 0;
  const stars = Math.round(rating ?? 0);
  const inStock = (stock ?? 0) > 0;

  const addToCart = () => {
    if (!requireLogin()) return;
    add({ id, slug: id, name, meta, price, mrp, img: image, tag });
    notify(`${name} added to basket`);
  };

  /* Open a submitted buyer video in the shared player. */
  const watchReview = (r) => setWatching({
    name: r.userName || "Vannu customer",
    stars: r.stars,
    text: r.text,
    video: resolveImg(r.videoUrl),
    productName: name,
  });

  /* Upload the optional clip first, then save the review itself. */
  const submitReview = async (e) => {
    e.preventDefault();
    setFormError("");
    const text = reviewText.trim();
    if (!text) {
      setFormError("Please write a few words about the product.");
      return;
    }

    setSubmitting(true);
    try {
      let videoUrl;
      if (videoFile) {
        const up = await ProductsApi.uploadReviewVideo(id, videoFile);
        videoUrl = up?.url;
      }
      const created = await ProductsApi.createReview(id, { stars: reviewStars, text, videoUrl });
      setReviews((prev) => [created, ...prev]);
      setMyStatus({ purchased: true, review: created });
      setReviewOpen(false);
      setReviewText("");
      setVideoFile(null);
      setReviewStars(5);
      notify("Thanks! Your review is now live.");
    } catch (err) {
      setFormError(err.message || "Couldn't submit your review. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container page-block">
      <Seo
        title={name}
        description={`${shortDesc ?? meta} ${inr(price)} · Free shipping over ${inr(config.freeShippingOver ?? 500)}.`}
        path={`/products/${id}`}
        image={image}
        type="product"
        jsonLd={{
          "@type": "Product",
          name,
          description: shortDesc ?? meta,
          image: [absoluteUrl(image)],
          brand: { "@type": "Brand", name: "Vannu" },
          offers: {
            "@type": "Offer",
            url: `${SITE_URL}/products/${id}`,
            price,
            priceCurrency: "INR",
            availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          },
        }}
      />
      {/* Breadcrumb */}
      <nav className="mb-6 flex items-center gap-2 text-sm text-text-muted" aria-label="Breadcrumb">
        <Link to="/" className="transition-colors hover:text-brand">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to="/products" className="transition-colors hover:text-brand">Products</Link>
        <span aria-hidden="true">/</span>
        <span className="text-text">{name}</span>
      </nav>

      {/* 2-column layout — stacks on mobile */}
      <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-12">
        {/* Left — image gallery */}
        <div>
          <div className="relative aspect-square overflow-hidden rounded-2xl border border-border bg-surface-2">
            {(() => {
              const webp = webpTwin(gallery[active]);
              const img = (
                <img
                  src={gallery[active]}
                  alt={name}
                  className="h-full w-full object-cover"
                  draggable={false}
                  fetchPriority="high"
                  decoding="async"
                  width={1000}
                  height={1000}
                />
              );
              return webp ? (
                <picture className="contents">
                  <source srcSet={webp} type="image/webp" />
                  {img}
                </picture>
              ) : (
                img
              );
            })()}
            {tag && <span className="card__tag green">{tag}</span>}
            {discount > 0 && (
              <span className="absolute right-4 top-4 rounded-full bg-brand-green px-3 py-1 text-xs font-bold text-white">
                {discount}% OFF
              </span>
            )}
          </div>

          {gallery.length > 1 && (
            <div className="mt-4 grid grid-cols-4 gap-3">
              {gallery.map((g, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-label={`View image ${i + 1}`}
                  aria-current={i === active}
                  className={`aspect-square overflow-hidden rounded-xl border-2 bg-surface-2 transition-all ${
                    i === active
                      ? "border-brand ring-2 ring-brand/20"
                      : "border-border hover:border-brand/50"
                  }`}
                >
                  {(() => {
                    const webp = webpTwin(g);
                    const img = (
                      <img src={g} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" draggable={false} />
                    );
                    return webp ? (
                      <picture className="contents">
                        <source srcSet={webp} type="image/webp" />
                        {img}
                      </picture>
                    ) : (
                      img
                    );
                  })()}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right — details */}
        <div className="flex flex-col">
          <h1 className="text-3xl font-extrabold leading-tight text-text md:text-4xl">
            {name}
          </h1>

          {/* Rating */}
          <div className="mt-3 flex items-center gap-2">
            <span className="text-accent-star text-lg tracking-wider" aria-hidden="true">
              {"★".repeat(stars)}
              <span className="text-border">{"★".repeat(5 - stars)}</span>
            </span>
            <span className="text-sm font-semibold text-text">{(rating ?? 0).toFixed(1)}</span>
            <span className="text-sm text-text-muted">({reviewCount} reviews)</span>
          </div>

          {/* Short description */}
          <p className="mt-4 leading-relaxed text-text-muted">{shortDesc}</p>

          {/* Price */}
          <div className="mt-6 flex items-baseline gap-3">
            <span className="text-3xl font-extrabold text-text">{inr(price)}</span>
            {mrp && (
              <>
                <s className="text-lg text-text-muted">{inr(mrp)}</s>
                {discount > 0 && (
                  <span className="rounded-full bg-brand-soft-bg px-2.5 py-0.5 text-xs font-bold text-brand">
                    Save {discount}%
                  </span>
                )}
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-text-muted">Inclusive of all taxes</p>

          {/* Add to cart */}
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Button
              variant="brand"
              onClick={addToCart}
              disabled={!inStock}
              className="flex-1 disabled:opacity-40 md:flex-none"
            >
              {inStock ? "Add to Cart" : "Out of Stock"}
            </Button>
            <Link to="/products" className="btn btn--outline">
              Continue Shopping
            </Link>
          </div>

          {/* Meta */}
          <div className="mt-8 space-y-2 border-t border-border pt-6 text-sm">
            <div className="flex justify-between">
              <span className="text-text-muted">Pack size</span>
              <span className="font-semibold text-text">{meta.split("·")[0]}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">Category</span>
              <span className="font-semibold text-text">
                {id.includes("sugarcane") ? "Sweetener" : "Fruit & Veg Powder"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">Availability</span>
              <span className={`font-semibold ${inStock ? "text-brand-green" : "text-red-500"}`}>
                {inStock ? "In stock" : "Out of stock"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-16">
        <div className="flex gap-8 border-b border-border" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "desc"}
            onClick={() => setTab("desc")}
            className={`-mb-px border-b-2 pb-3 text-base font-semibold transition-colors ${
              tab === "desc"
                ? "border-brand text-brand"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            Description &amp; Ingredients
          </button>
          {nutrition.length > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "nutrition"}
              onClick={() => setTab("nutrition")}
              className={`-mb-px border-b-2 pb-3 text-base font-semibold transition-colors ${
                tab === "nutrition"
                  ? "border-brand text-brand"
                  : "border-transparent text-text-muted hover:text-text"
              }`}
            >
              Nutritional Information
            </button>
          )}
        </div>

        <div className="py-8">
          {tab === "desc" ? (
            <div className="max-w-3xl">
              <p className="leading-relaxed text-text-muted">{description}</p>
              {ingredients?.length > 0 && (
                <>
                  <h3 className="mt-8 text-lg font-bold text-text">Ingredients</h3>
                  <ul className="mt-4 space-y-2">
                    {ingredients.map((ing) => (
                      <li key={ing} className="flex items-start gap-3 text-text-muted">
                        <span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-brand-green" aria-hidden="true" />
                        {ing}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : (
            <div className="max-w-2xl">
              <div className="overflow-hidden rounded-xl border border-border">
                {nutrition.map((n, i) => (
                  <div
                    key={n.label}
                    className={`flex justify-between px-5 py-3 text-sm ${
                      i % 2 === 0 ? "bg-surface-2" : "bg-surface"
                    }`}
                  >
                    <span className="text-text-muted">{n.label}</span>
                    <span className="font-semibold text-text">{n.value}</span>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs text-text-muted">
                Approximate values per 100g. Refer to the pack for the full label.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Customer reviews — verified buyers only (text required, video optional) */}
      <section className="mt-16" aria-labelledby="reviews-heading">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="reviews-heading" className="text-2xl font-extrabold text-text md:text-3xl">
              Customer Reviews
            </h2>
            <p className="mt-1 text-sm text-text-muted">
              {reviewCount > 0
                ? `${(rating ?? 0).toFixed(1)} average · ${reviewCount} review${reviewCount === 1 ? "" : "s"}`
                : "No reviews yet."}
            </p>
          </div>
          {isAuthed && myStatus?.purchased && !myStatus?.review && !reviewOpen && (
            <Button variant="brand" onClick={() => setReviewOpen(true)}>
              Write a review
            </Button>
          )}
        </div>

        {!isAuthed && (
          <p className="mt-5 rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm text-text-muted">
            <Link to="/login" className="link-green font-semibold">Sign in</Link> to review a product you&apos;ve bought.
          </p>
        )}

        {isAuthed && myStatus && !myStatus.purchased && (
          <p className="mt-5 rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm text-text-muted">
            Only verified buyers can review this product — place an order to share your experience.
          </p>
        )}

        {isAuthed && myStatus?.review && (
          <div className="mt-5 rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm">
            <strong className="text-text">Your review</strong>
            <span className="ml-2 text-accent-star" aria-hidden="true">
              {"★".repeat(myStatus.review.stars)}{"☆".repeat(5 - myStatus.review.stars)}
            </span>
            <p className="mt-1 text-text-muted">{myStatus.review.text}</p>
            {myStatus.review.videoUrl && (
              <button
                type="button"
                className="review__video mt-2"
                onClick={() => watchReview({ ...myStatus.review, userName: "You" })}
              >
                <span className="review__video-play" aria-hidden="true">▶</span>
                Watch your video review
              </button>
            )}
          </div>
        )}

        {reviewOpen && (
          <form onSubmit={submitReview} className="mt-6 rounded-2xl border border-border bg-surface p-5 md:p-6">
            <h3 className="text-lg font-bold text-text">Write a review</h3>
            <p className="mt-1 text-sm text-text-muted">
              You bought this product — tell others what you think.
            </p>

            <div className="mt-5">
              <span className="text-sm font-semibold text-text">Rating</span>
              <div className="mt-2 flex items-center gap-1" role="radiogroup" aria-label="Star rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={reviewStars === n}
                    aria-label={`${n} star${n === 1 ? "" : "s"}`}
                    onMouseEnter={() => setHoverStars(n)}
                    onMouseLeave={() => setHoverStars(0)}
                    onClick={() => setReviewStars(n)}
                    className="text-3xl leading-none transition-transform hover:scale-110"
                    style={{ color: n <= (hoverStars || reviewStars) ? "var(--accent-star)" : "var(--border)" }}
                  >
                    ★
                  </button>
                ))}
                <span className="ml-2 text-sm text-text-muted">{reviewStars} / 5</span>
              </div>
            </div>

            <label className="mt-5 block">
              <span className="text-sm font-semibold text-text">Your review</span>
              <textarea
                value={reviewText}
                onChange={(e) => setReviewText(e.target.value)}
                rows={4}
                maxLength={2000}
                required
                placeholder="How does it taste? How do you use it?"
                className="mt-2 w-full rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm text-text outline-none focus:border-brand"
              />
            </label>

            <label className="mt-4 block">
              <span className="text-sm font-semibold text-text">
                Video review{" "}
                <span className="font-normal text-text-muted">(optional · MP4, WebM or MOV · max 50 MB)</span>
              </span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
                className="mt-2 block w-full text-sm text-text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-brand-soft-bg file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand"
              />
              {videoFile && (
                <span className="mt-1 block text-xs text-text-muted">
                  {videoFile.name} · {(videoFile.size / (1024 * 1024)).toFixed(1)} MB
                </span>
              )}
            </label>

            {formError && <p className="mt-4 text-sm font-semibold text-red-500">{formError}</p>}

            <div className="mt-5 flex flex-wrap gap-3">
              <Button variant="brand" type="submit" disabled={submitting}>
                {submitting ? "Submitting…" : "Submit review"}
              </Button>
              <button
                type="button"
                className="btn btn--outline"
                onClick={() => { setReviewOpen(false); setFormError(""); }}
                disabled={submitting}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {reviews.length === 0 ? (
          <p className="mt-8 rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
            No reviews yet — verified buyers can be the first to share their experience.
          </p>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {reviews.map((r) => (
              <article className="review" key={r.id}>
                <div className="review__stars">{"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}</div>
                <p>“{r.text}”</p>
                {r.videoUrl && (
                  <button type="button" className="review__video" onClick={() => watchReview(r)}>
                    <span className="review__video-play" aria-hidden="true">▶</span>
                    Watch video review
                  </button>
                )}
                <div className="review__who">
                  <span className="review-avatar">{(r.userName || "V")[0]}</span>
                  <div>
                    <strong>{r.userName || "Vannu customer"}</strong>
                    <div className="review__verified">
                      Verified buyer
                      {r.createdAt
                        ? ` · ${new Date(r.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
                        : ""}
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Related products */}
      {related.length > 0 && (
        <section className="mt-16">
          <div className="flex items-end justify-between">
            <h2 className="text-2xl font-extrabold text-text md:text-3xl">Related Products</h2>
            <Link to="/products" className="link-green text-sm">
              View all →
            </Link>
          </div>
          <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
            {related.map((p) => (
              <ProductCard key={p.id} p={p} />
            ))}
          </div>
        </section>
      )}

      <VideoReviewModal review={watching} onClose={() => setWatching(null)} />
    </div>
  );
}
