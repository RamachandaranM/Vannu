import { Link } from "react-router-dom";
import { useStore } from "../../context/StoreContext";
import { useToast } from "../../context/ToastContext";
import useRequireLogin from "../../hooks/useRequireLogin";
import { inr } from "../../utils/format";
import { Button } from "./controls";

export default function ProductCard({ p, interactive = true }) {
  const { add } = useStore();
  const { notify } = useToast();
  const requireLogin = useRequireLogin("Login to add items to your basket.");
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
          <img src={p.img} alt={p.name} loading="lazy" decoding="async" draggable={false} width={1000} height={1000} />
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
