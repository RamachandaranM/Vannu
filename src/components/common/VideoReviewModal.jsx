import { useEffect, useRef } from "react";

/* Video-review player: dimmed backdrop, portrait dialog, Esc / backdrop / ✕
   to close, page scroll locked while open. Used on the product detail page for
   purchase-gated customer video reviews. */
export default function VideoReviewModal({ review, onClose }) {
  const closeRef = useRef(null);

  useEffect(() => {
    if (!review) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [review, onClose]);

  if (!review) return null;

  return (
    <div
      className="vmodal"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="vmodal__dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Video review by ${review.name}`}
      >
        <button
          ref={closeRef}
          type="button"
          className="vmodal__close"
          onClick={onClose}
          aria-label="Close video review"
        >
          ✕
        </button>

        <div className="vmodal__media">
          <video
            key={review.video}
            src={review.video}
            poster={review.poster}
            controls
            autoPlay
            playsInline
            preload="metadata"
          />
        </div>

        <div className="vmodal__body">
          <div className="vmodal__stars" aria-hidden="true">
            {"★".repeat(review.stars)}{"☆".repeat(5 - review.stars)}
          </div>
          <p className="vmodal__text">“{review.text}”</p>
          <div className="vmodal__who">
            <span className="review-avatar">{review.name[0]}</span>
            <div>
              <strong>{review.name}</strong>
              <div className="review__verified">
                Verified buyer{review.productName ? ` · ${review.productName}` : ""}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
