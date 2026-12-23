export function Button({ variant = "dark", size, ghost, className = "", children, ...rest }) {
  const cls = ["btn", `btn--${ghost ? "ghost" : variant}`, size === "sm" ? "btn--sm" : "", className]
    .filter(Boolean)
    .join(" ");
  return (
    <button className={cls} {...rest}>
      {children}
    </button>
  );
}

export function Badge({ children }) {
  return <span className="badge">⭐ {children}</span>;
}

export function SectionHeading({ eyebrow, title, sub, center }) {
  return (
    <div className={`section-head${center ? " center" : ""}`}>
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h2>{title}</h2>
      {sub && <p>{sub}</p>}
    </div>
  );
}

export function PageHero({ eyebrow, title, sub }) {
  return (
    <div className="page-hero">
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
  );
}

export function Field({ label, type = "text", placeholder, name, value, onChange, className = "" }) {
  return (
    <label className={`field ${className}`}>
      {label && <span className="field__label">{label}</span>}
      <input
        type={type}
        name={name}
        placeholder={placeholder}
        value={value ?? ""}
        onChange={onChange}
      />
    </label>
  );
}

export function EmptyState({ image, title, sub, action }) {
  return (
    <div className="empty">
      {image && <img src={image} alt="" loading="lazy" decoding="async" />}
      <h3>{title}</h3>
      {sub && <p>{sub}</p>}
      {action}
    </div>
  );
}
