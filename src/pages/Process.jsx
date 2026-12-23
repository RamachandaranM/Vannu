import { Link } from "react-router-dom";
import { PageHero } from "../components/common/controls";
import { PROCESS_STEPS, PRODUCT_RANGE } from "../data/site";
import Seo from "../components/common/Seo";

export default function Process() {
  return (
    <section className="process process--page">
      <Seo
        title="How We Make Our Fruit Powders"
        description="See how Vannu turns ripe fruit into powder — cleaning, cutting, low-temperature drying, grinding and airtight packing."
        path="/ourprocess"
      />
      <div className="container">
        <PageHero
          title="From Fruit to Powder"
          sub="We turn ripe fruit into shelf-stable powders through cleaning, drying, grinding and careful packing."
        />

        <div className="process__block">
          <div className="process__head">
            <div className="process__emoji" aria-hidden="true">🧺</div>
            <h2 className="process__title">Our Process</h2>
          </div>
          <div className="process__grid">
            {PROCESS_STEPS.map((s, idx) => (
              <article className="step step--card" key={s.title}>
                <span className="step__n">{idx + 1}</span>
                <picture className="contents">
                  {s.imgWebp && <source srcSet={s.imgWebp} type="image/webp" />}
                  <img src={s.img} alt={s.title} loading="lazy" decoding="async" width={960} height={524} />
                </picture>
                <h4>{s.title}</h4>
                <p>{s.desc}</p>
              </article>
            ))}
          </div>
        </div>

        <div className="process__block">
          <h2 className="process__title">Our Range</h2>
          <div className="nutrition__grid">
            {PRODUCT_RANGE.map((n) => (
              <article className="nutrition" key={n.title}>
                <h4>{n.title}</h4>
                <p>{n.desc}</p>
              </article>
            ))}
          </div>
        </div>

        <div className="section-cta">
          <Link className="btn btn--brand" to="/products">Explore Our Products →</Link>
        </div>
      </div>
    </section>
  );
}
