import { LEAF, VALUE_PROPS } from "../../data/site";
import { useStoreConfig } from "../../context/StoreConfigContext";
import { inr } from "../../utils/format";

export default function ValueProps() {
  const { config } = useStoreConfig();
  const freeOver = Number(config.freeShippingOver ?? 500);

  return (
    <section className="values">
      <div className="container values__grid">
        {VALUE_PROPS.map((v, idx) => (
          <div className="value" key={v.title}>
            <div className="value__icon">
              {idx === 0 ? <img src={LEAF} alt="" loading="lazy" decoding="async" width={48} height={48} /> : <span aria-hidden="true">{v.icon}</span>}
            </div>
            <h3>{v.title}</h3>
            <p>
              {v.title === "Free Shipping"
                ? `Free delivery on orders above ${inr(freeOver)}.`
                : v.desc}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
