import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

/* =============================================================
   DepthCarousel — coverflow-style 3D stage for the product list.

   The centred card sits full size while its neighbours step
   sideways (x), recede into the scene (translateZ), scale down,
   fade and blur — all computed from ONE continuous position
   value, so every transition is interpolated across many frames
   (critically-damped spring in a single rAF loop) instead of
   snapping between discrete states.

   Inputs: pointer drag with parallax + rubber-band edges,
   wheel (hover, with cooldown), arrow buttons, dots, keyboard,
   click/tap on a side card to focus it, and a subtle tilt
   driven by the page scroll position.
   ============================================================= */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Shared hook — pages fall back to the plain grid when the user
    asked the OS to reduce motion. */
export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

export default function DepthCarousel({ items, itemKey, renderItem, ariaLabel = "Product showcase" }) {
  const n = items.length;

  /* ---------- persistent animation state (refs → no re-render per frame) ---------- */
  const stageRef = useRef(null);      // perspective container
  const tiltRef = useRef(null);       // scroll-parallax layer
  const itemEls = useRef([]);         // one DOM node per item
  const itemStyle = useRef([]);       // last-written style cache per item
  const posRef = useRef(-0.9);        // continuous position (starts behind → glide-in on mount)
  const velRef = useRef(0);           // spring velocity (index/s)
  const indexRef = useRef(0);         // integer target index
  const dragRef = useRef(null);       // active pointer drag
  const suppressClickRef = useRef(false);
  const wheelRef = useRef({ acc: 0, coolUntil: 0, idle: 0 });
  const scrollDirtyRef = useRef(true);
  const lastTiltRef = useRef(null);
  const activeRef = useRef(0);
  const kickRef = useRef(null);
  const paintRef = useRef(null);

  const [active, setActive] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [stageW, setStageW] = useState(0);
  const [cardW, setCardW] = useState(0);
  const [cardH, setCardH] = useState(0);

  const nRef = useRef(n); nRef.current = n;

  /* ---------- geometry, auto-fitted from the measured stage + card ---------- */
  /* The ring wraps: the centred card always has neighbours on BOTH sides, so
     the group reads centred at every index. Spacing is solved so the furthest
     visible card still fits INSIDE the stage — nothing ever clips. */
  const geo = useMemo(() => {
    const w = stageW || 1200;
    const cw = cardW || 300;
    const compact = w < 760;
    const scale = compact ? 0.17 : 0.145;
    const window = 2;                                  // visible reach from centre (|rel| ≤ 2)
    const scaleAtWin = 1 - window * scale;
    const spacing = clamp((w / 2 - (cw * scaleAtWin) / 2) / window, 120, compact ? 278 : 284);
    return {
      spacing,
      depth: clamp(spacing * 1.05, 140, 320),
      scale,
      blur: compact ? 2.6 : 3.4,
      fade: 0.3,
      window,
    };
  }, [stageW, cardW]);
  const geoRef = useRef(geo); geoRef.current = geo;

  /* ---------- per-item paint: transform / blur / opacity from one float ---------- */
  const paint = useCallback(() => {
    const g = geoRef.current;
    const count = nRef.current;
    if (count <= 0) return;
    const pos = posRef.current;

    for (let i = 0; i < count; i++) {
      const el = itemEls.current[i];
      if (!el) continue;
      const meta = (itemStyle.current[i] ||= {});
      let rel = i - pos;
      rel -= count * Math.round(rel / count);   // shortest way around the ring
      const abs = Math.abs(rel);

      if (abs > g.window) {
        if (meta.vis !== "h") {
          el.style.visibility = "hidden";
          el.style.opacity = "0";
          el.style.transform = "translate3d(0,0,-2400px)";
          el.style.filter = "none";
          /* record what we wrote — otherwise the return-to-view pass below
             sees "unchanged" caches and skips rewriting, leaving the card
             stuck invisible / sent to the far background */
          meta.vis = "h"; meta.op = "0"; meta.tf = "translate3d(0,0,-2400px)"; meta.fl = "none";
        }
        continue;
      }
      if (meta.vis !== "v") { el.style.visibility = ""; meta.vis = "v"; }

      const dir = rel < 0 ? -1 : 1;
      const x = rel * g.spacing;
      const z = -abs * g.depth;
      const y = Math.pow(abs, 1.5) * 16;                   // gentle stage-floor arc
      const s = 1 - Math.min(abs, 3) * g.scale;
      const rot = -dir * Math.min(abs, 1.6) * 9;           // coverflow twist
      const blurPx = clamp(abs * g.blur, 0, 7);
      const op = clamp(1 - abs * g.fade, 0.06, 1);

      const tf = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateY(${rot.toFixed(2)}deg) scale(${s.toFixed(4)})`;
      const fl = blurPx < 0.04 ? "none" : `blur(${blurPx.toFixed(2)}px)`;
      const opS = op.toFixed(3);

      if (meta.tf !== tf) { el.style.transform = tf; meta.tf = tf; }
      if (meta.fl !== fl) { el.style.filter = fl; meta.fl = fl; }
      if (meta.op !== opS) { el.style.opacity = opS; meta.op = opS; }
    }

    /* active index (wrapped) → dots, arrows, is-active class, aria-live */
    const r = ((Math.round(pos) % count) + count) % count;
    if (r !== activeRef.current) {
      activeRef.current = r;
      setActive(r);
      for (let i = 0; i < count; i++) {
        itemEls.current[i]?.classList.toggle("is-active", i === r);
      }
    }
  }, []);
  paintRef.current = paint;

  /* ---------- the single rAF loop: spring + paint + scroll tilt ---------- */
  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    const tilt = () => {
      const el = stageRef.current;
      const layer = tiltRef.current;
      if (!el || !layer) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      if (r.bottom < -60 || r.top > vh + 60) {
        if (lastTiltRef.current !== "") { layer.style.transform = ""; lastTiltRef.current = ""; }
        return;
      }
      const prog = clamp((r.top + r.height / 2 - vh / 2) / vh, -1, 1);
      const tf = `translateY(${(prog * 14).toFixed(1)}px) rotateX(${(prog * 2.4).toFixed(2)}deg)`;
      if (tf !== lastTiltRef.current) { layer.style.transform = tf; lastTiltRef.current = tf; }
    };

    const loop = (t) => {
      const dt = clamp((t - last) / 1000, 0.001, 1 / 30);
      last = t;

      let animating = false;
      if (!dragRef.current) {
        const k = 175, c = 21.5;                            // spring stiffness / damping
        const diff = indexRef.current - posRef.current;
        if (Math.abs(diff) > 0.0004 || Math.abs(velRef.current) > 0.002) {
          velRef.current += (k * diff - c * velRef.current) * dt;
          posRef.current += velRef.current * dt;
          animating = true;
        } else {
          posRef.current = indexRef.current;
          velRef.current = 0;
        }
      } else {
        animating = true;                                   // follow the pointer directly
      }

      paint();
      if (scrollDirtyRef.current) { tilt(); scrollDirtyRef.current = false; }

      raf = animating || scrollDirtyRef.current ? requestAnimationFrame(loop) : 0;
    };

    kickRef.current = () => {
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); }
      scrollDirtyRef.current = true;                        // cheap: re-checked next frame
    };

    raf = requestAnimationFrame(loop);                      // entrance glide + first paint
    return () => {
      cancelAnimationFrame(raf);
      raf = 0;
      kickRef.current = null;
    };
  }, [paint]);

  /* ---------- paint before first browser paint; re-wrap when the list changes ---------- */
  const prevCountRef = useRef(null);
  useLayoutEffect(() => {
    const count = nRef.current;
    /* a filter change must not spin the ring a full turn — snap to the same
       product's wrapped position instead. The very first data load (0 → n)
       must keep the entrance glide toward the first product. */
    if (prevCountRef.current !== null && prevCountRef.current > 0 && prevCountRef.current !== count && count > 0) {
      const wrapped = ((Math.round(posRef.current) % count) + count) % count;
      posRef.current = wrapped;
      indexRef.current = wrapped;
      velRef.current = 0;
    }
    prevCountRef.current = count;
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  /* ---------- measure stage + card height for the stage box ---------- */
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      setStageW(el.clientWidth);
      const card = itemEls.current[0]?.firstElementChild;
      if (card) { setCardW(card.offsetWidth); setCardH(card.offsetHeight); }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [items]);

  /* ---------- global listeners: scroll tilt + non-passive wheel ---------- */
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onScroll = () => { scrollDirtyRef.current = true; kickRef.current?.(); };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    const onWheel = (e) => {
      if (nRef.current <= 1 || dragRef.current) return;
      /* Only horizontal gestures steer the shelf. Vertical wheel/trackpad
         motion belongs to the page, so it must scroll instead of changing
         products. */
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || !e.deltaX) {
        wheelRef.current.acc = 0;
        return;
      }
      e.preventDefault();
      const w = wheelRef.current;
      const now = performance.now();
      if (now < w.coolUntil) return;
      w.acc += e.deltaX;
      clearTimeout(w.idle);
      w.idle = setTimeout(() => (wheelRef.current.acc = 0), 180);
      if (Math.abs(wheelRef.current.acc) >= 55) {
        step(wheelRef.current.acc > 0 ? 1 : -1);
        wheelRef.current.acc = 0;
        w.coolUntil = now + 400;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      el.removeEventListener("wheel", onWheel);
      clearTimeout(wheelRef.current.idle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- navigation (index is unbounded; the ring wraps in paint) ---------- */
  const step = (dir) => {
    if (nRef.current <= 1) return;
    indexRef.current += dir;
    kickRef.current?.();
  };

  const goTo = (i) => {
    const count = nRef.current;
    if (count <= 1) return;
    const curIdx = ((Math.round(posRef.current) % count) + count) % count;
    let delta = i - curIdx;
    if (delta > count / 2) delta -= count;
    else if (delta < -count / 2) delta += count;
    indexRef.current = Math.round(posRef.current) + delta;
    kickRef.current?.();
  };

  /* ---------- pointer drag: horizontal steers the ring, vertical scrolls ---------- */
  const onPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.target.closest("button, a, input, select, textarea")) return;  // card CTAs stay clickable
    dragRef.current = {
      id: e.pointerId, startX: e.clientX, startY: e.clientY, lastY: e.clientY,
      startPos: posRef.current, moved: false, mode: null,   // mode decided after 7px
    };
    try { stageRef.current?.setPointerCapture?.(e.pointerId); } catch { /* synthetic/lost pointers */ }
    setDragging(true);
  };

  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (!d.mode) {
      if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;    // still undecided
      d.mode = nRef.current > 1 && Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    }
    d.moved = true;

    if (d.mode === "x") {
      posRef.current = d.startPos - dx / geoRef.current.spacing;  // parallax, wraps freely
      paintRef.current?.();
    } else {
      /* vertical drag on the stage scrolls the page (mouse drag = touch-style) */
      window.scrollBy(0, d.lastY - e.clientY);
      d.lastY = e.clientY;
    }
  };

  const endDrag = (e, flick) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    dragRef.current = null;
    setDragging(false);
    if (stageRef.current?.hasPointerCapture?.(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId);
    }
    if (!d.moved || d.mode === "y") {
      /* a tap, or a vertical page-scroll drag: leave the carousel position alone */
      indexRef.current = Math.round(posRef.current);
      kickRef.current?.();
      return;
    }
    /* horizontal gesture: snap to the nearest card, flick advances one more */
    suppressClickRef.current = true;                       // a drag must not become a click
    requestAnimationFrame(() => (suppressClickRef.current = false));
    const travelled = d.startPos - posRef.current;
    let target = Math.round(posRef.current);
    if (flick && target === Math.round(d.startPos) && Math.abs(travelled) > 0.16) {
      target = Math.round(d.startPos) + (travelled > 0 ? 1 : -1);
    }
    indexRef.current = target;
    kickRef.current?.();
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (e.key === "Home") { e.preventDefault(); goTo(0); }
    else if (e.key === "End") { e.preventDefault(); goTo(nRef.current - 1); }
  };

  const count = items.length;
  const chevron = (path) => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );

  return (
    <div className="depth__viewport">
      <div
        ref={stageRef}
        className={`depth${dragging ? " is-dragging" : ""}`}
        style={cardH ? { height: cardH + 26 } : undefined}
        tabIndex={0}
        role="group"
        aria-roledescription="carousel"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, true)}
        onPointerCancel={(e) => endDrag(e, false)}
        onDragStart={(e) => e.preventDefault()}
      >
        <div className="depth__tilt" ref={tiltRef}>
          <div className="depth__track">
            {items.map((p, i) => {
              const isActive = activeRef.current === i;
              return (
                <div
                  key={itemKey ? itemKey(p) : p.id ?? i}
                  ref={(el) => { itemEls.current[i] = el; itemStyle.current[i] = null; }}
                  className={`depth__item${isActive ? " is-active" : ""}`}
                  aria-hidden={isActive ? undefined : "true"}
                  onClick={(e) => {
                    if (suppressClickRef.current) return;
                    if (e.target.closest("button, a")) return;
                    if (i === activeRef.current) return;
                    goTo(i);
                  }}
                >
                  {renderItem(p, isActive)}
                </div>
              );
            })}
          </div>
        </div>
        <p className="depth__status" aria-live="polite">
          {`${active + 1} of ${count}: ${items[active]?.name ?? ""}`}
        </p>
      </div>

      <div className="depth__nav">
        <button type="button" className="depth__arrow" onClick={() => step(-1)}
          aria-label="Previous product">
          {chevron("M15 5l-7 7 7 7")}
        </button>

        {count <= 12 ? (
          <div className="depth__dots">
            {items.map((p, i) => (
              <button key={itemKey ? itemKey(p) : p.id ?? i} type="button"
                className={active === i ? "on" : ""}
                aria-label={`Show ${p.name}`}
                aria-current={active === i ? "true" : undefined}
                onClick={() => goTo(i)} />
            ))}
          </div>
        ) : (
          <span className="depth__counter">{active + 1} / {count}</span>
        )}

        <button type="button" className="depth__arrow" onClick={() => step(1)}
          aria-label="Next product">
          {chevron("M9 5l7 7-7 7")}
        </button>
      </div>
    </div>
  );
}
