import { Link } from "react-router-dom";
import { useStore } from "../../context/StoreContext";
import { useToast } from "../../context/ToastContext";
import useRequireLogin from "../../hooks/useRequireLogin";
import { inr } from "../../utils/format";
import { webpTwin } from "../../services/api";
import { Button } from "./controls";

export default function ProductCard({ p, interactive = true }) {
  const { add } = useStore();
  const { notify } = useToast();
  const requireLogin = useRequireLogin("Login to add items to your basket.");
  const webp = webpTwin(p.img);
  const img = (
    <img src={p.img} alt={p.name} loading="lazy" decoding="async" draggable={false} width={1000} height={1000} />
  );
  const tabIndex = interactive ? undefined : -1;
  return (
    <article className="card">
      <div className="card__media">
        <Link
          to={`/products/${p.id}`}
          className="card__media-link"
          tabIndex={tabIndex}
          aria-label={`View ${p.name}`}
        >
          {webp ? (
            <picture className="contents">
              <source srcSet={webp} type="image/webp" />
              {img}
            </picture>
          ) : (
            img
          )}
        </Link>
        {p.tag && <span className={`card__tag${p.tag === "Bestseller" || p.tag === "New" ? " green" : ""}`}>{p.tag}</span>}
      </div>
      <div className="card__body">
        <h3 className="card__name">
          <Link to={`/products/${p.id}`} tabIndex={tabIndex}>
            {p.name}
          </Link>
        </h3>
        <div className="card__meta">{p.meta}</div>
        <div className="card__price">
          {inr(p.price)} {p.mrp && <s>{inr(p.mrp)}</s>}
        </div>
        <Button
          variant="brand"
          className="card__btn"
          tabIndex={tabIndex}
          onClick={() => {
            if (!requireLogin()) return;
            add(p);
            notify(`${p.name} added to basket`);
          }}
        >
          Add to Cart
        </Button>
      </div>
    </article>
  );
}
