import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "../common/controls";
import { HERO_SLIDES } from "../../data/site";

export default function Hero() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((v) => (v + 1) % HERO_SLIDES.length), 4500);
    return () => clearInterval(t);
  }, []);

  return (
    <section className="hero">
      <div className="container hero__grid">
        <div>
          <Badge>Made from Ripe Fruit</Badge>
          <h1>Nutrition, <span>Simplified.</span></h1>
          <p className="hero__sub">
            Banana and sugarcane powders made from ripe fruit. No preservatives,
            no added sugar — just fruit, dried and ground into a scoop.
          </p>
          <div className="hero__cta">
            <Link className="btn btn--dark" to="/products">Shop Now →</Link>
            <Link className="btn btn--ghost" to="/ourprocess">Learn More</Link>
          </div>
        </div>

        <div className="carousel" aria-roledescription="carousel" aria-label="Fresh produce">
          <div className="carousel__viewport">
            {HERO_SLIDES.map((s, idx) => (
              /* Slides stay eager: the stacked opacity-0 images count as
                 "offscreen" to lazy loading, so lazy slides would only start
                 downloading when they rotate in. The first slide is high
                 priority (and preloaded from index.html); the rest use the
                 default priority so they finish in the background. */
              <picture key={s.alt} className="contents">
                {s.imgWebp && <source srcSet={s.imgWebp} type="image/webp" />}
                <img
                  src={s.img}
                  alt={s.alt}
                  draggable={false}
                  className={idx === i ? "on" : ""}
                  aria-hidden={idx !== i}
                  loading="eager"
                  fetchPriority={idx === 0 ? "high" : "auto"}
                  decoding="async"
                />
              </picture>
            ))}
          </div>
          <button className="carousel__arrow left" onClick={() => setI((i - 1 + HERO_SLIDES.length) % HERO_SLIDES.length)} aria-label="Previous">‹</button>
          <button className="carousel__arrow right" onClick={() => setI((i + 1) % HERO_SLIDES.length)} aria-label="Next">›</button>
          <div className="carousel__dots">
            {HERO_SLIDES.map((s, d) => (
              <button key={s.alt} className={d === i ? "on" : ""} onClick={() => setI(d)} aria-label={`Slide ${d + 1}`} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
