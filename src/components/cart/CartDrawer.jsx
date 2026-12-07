import { useNavigate } from "react-router-dom";
import { useStore } from "../../context/StoreContext";
import { inr } from "../../utils/format";
import { Button, EmptyState } from "../common/controls";
import emptyImg from "../../assets/Cart_empty.png";

export default function CartDrawer() {
  const { cart, count, subtotal, shipping, total, remove, setQty, cartOpen, setCartOpen } = useStore();
  const navigate = useNavigate();
  const close = () => setCartOpen(false);

  return (
    <>
      <div className={`overlay${cartOpen ? " show" : ""}`} onClick={close} aria-hidden="true" />
      <aside className={`drawer${cartOpen ? " open" : ""}`} aria-label="Your Basket">
        <div className="drawer__head">
          <h2>Your Basket</h2>
          <button className="drawer__close" onClick={close} aria-label="Close basket">✕</button>
        </div>

        {cart.length === 0 ? (
          <EmptyState
            image={emptyImg}
            title="Your basket is empty"
            sub="Add some fruit powders to get started."
            action={<Button variant="brand" onClick={close}>Start shopping</Button>}
          />
        ) : (
          <>
            <div className="cart-lines">
              {cart.map((l) => (
                <div className="cart-line" key={l.id}>
                  <img src={l.img} alt={l.name} loading="lazy" decoding="async" />
                  <div className="cart-line__info">
                    <div className="cart-line__name">{l.name}</div>
                    <div className="cart-line__price">{inr(l.price)}</div>
                    <div className="qty">
                      <button onClick={() => setQty(l.id, l.qty - 1)} aria-label="Decrease">−</button>
                      <span>{l.qty}</span>
                      <button onClick={() => setQty(l.id, l.qty + 1)} aria-label="Increase">+</button>
                    </div>
                  </div>
                  <button className="cart-line__x" onClick={() => remove(l.id)} aria-label={`Remove ${l.name}`}>✕</button>
                </div>
              ))}
            </div>

            <div className="drawer__foot">
              <div className="drawer__row"><span>Subtotal ({count})</span><strong>{inr(subtotal)}</strong></div>
              <div className="drawer__row"><span>Shipping</span><strong>{shipping === 0 ? "Free" : inr(shipping)}</strong></div>
              <div className="drawer__row drawer__row--total"><span>Total Amount:</span><strong>{inr(total)}</strong></div>
              <Button variant="dark" style={{ width: "100%" }} onClick={() => { close(); navigate("/checkout"); }}>
                Checkout now
              </Button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
