import { useEffect, useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import { AdminApi, resolveImg } from "../services/api";
import { LOW_STOCK_THRESHOLD } from "../data/admin";
import { inr } from "../utils/format";
import { useToast } from "../context/ToastContext";
import ProductForm from "../components/admin/ProductForm";

/* API entity -> editor/table UI row */
const toRow = (p) => ({
  id: p.slug,
  slug: p.slug,
  name: p.name,
  meta: p.meta,
  price: p.price,
  mrp: p.mrp,
  stock: p.stock,
  img: resolveImg(p.image),
  image: p.image,
  tag: p.tag,
  category: p.category,
  shortDesc: p.shortDesc,
  description: p.description,
  ingredients: p.ingredients,
  isActive: p.isActive,
});

export default function AdminProducts() {
  const [rows, setRows] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null); // null | "new" | row
  const [saving, setSaving] = useState(false);
  /* Selected rows for bulk delete — keyed by product slug */
  const [selected, setSelected] = useState(() => new Set());
  const selectAllRef = useRef(null);

  const { notify, confirm } = useToast();

  const refresh = () =>
    AdminApi.products()
      .then((list) => {
        setRows(list.map(toRow));
        setError(null);
        /* Drop selections whose product disappeared / is already hidden */
        setSelected((prev) => {
          const keep = new Set();
          for (const p of list) if (p.isActive !== false && prev.has(p.slug)) keep.add(p.slug);
          return keep;
        });
      })
      .catch((e) => setError(e.message || "Couldn't load products."));

  useEffect(() => {
    let alive = true;
    refresh().catch(() => { if (alive) setError("Couldn't load products."); });
    return () => { alive = false; };
  }, []);

  const search = (q) => q.toLowerCase();
  const filtered = useMemo(
    () => (rows ?? []).filter((p) => p.name.toLowerCase().includes(search(query)) || p.id.includes(search(query))),
    [rows, query]
  );

  /* data is the ProductForm collection (already maps cleanly onto SaveProductRequest) */
  const save = async (data) => {
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        slug: data.slug,
        name: data.name,
        meta: data.meta || "",
        tag: data.tag || null,
        category: data.category || "Fruit",
        price: Number(data.price),
        mrp: data.mrp ? Number(data.mrp) : null,
        image: data.image || "",
        shortDesc: data.shortDesc || "",
        description: data.description || "",
        ingredients: data.ingredients || null,
        stock: Number(data.stock) || 0,
        isActive: editing === "new" ? true : data.isActive !== false,
      };
      if (editing === "new") {
        await AdminApi.createProduct(payload);
        notify(`"${payload.name}" added to store.`);
      } else {
        await AdminApi.updateProduct(editing.slug, payload);
        notify(`"${payload.name}" updated.`);
      }
      setEditing(null);
      await refresh();
    } catch (e) {
      notify(e.message || "Save failed.");
      throw e; // keep the form open on failure
    } finally {
      setSaving(false);
    }
  };

  /* Soft delete — hidden from the storefront, order history stays intact */
  const remove = (p) => {
    confirm(`Hide "${p.name}" from the store? Order history referencing it stays intact.`, async () => {
      try {
        const res = await AdminApi.deactivateProduct(p.slug);
        notify(res.isActive === false ? `"${p.name}" hidden from the store.` : "Product removed.");
        await refresh();
      } catch (e) {
        notify(e.message || "Delete failed.");
      }
    });
  };

  /* Re-show — the inverse of Delete for already-hidden rows (there is no
     other path back to visible, so one click here must be enough) */
  const show = async (p) => {
    try {
      await AdminApi.updateProduct(p.slug, {
        slug: p.slug,
        name: p.name,
        meta: p.meta || "",
        tag: p.tag || null,
        category: p.category || "Fruit",
        price: Number(p.price),
        mrp: p.mrp ? Number(p.mrp) : null,
        image: p.image || "",
        shortDesc: p.shortDesc || "",
        description: p.description || "",
        ingredients: p.ingredients || null,
        stock: Number(p.stock) || 0,
        isActive: true,
      });
      notify(`"${p.name}" is back on the store.`);
      await refresh();
    } catch (e) {
      notify(e.message || "Couldn't show the product again.");
    }
  };

  /* ---- bulk selection + delete (same soft-delete as a single Delete) ---- */
  const selectables = useMemo(() => filtered.filter((p) => p.isActive !== false), [filtered]);
  const allSelected = selectables.length > 0 && selectables.every((p) => selected.has(p.id));
  const someSelected = selectables.some((p) => selected.has(p.id));

  /* Header checkbox shows the indeterminate dash when only part is selected */
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected && !allSelected;
  }, [someSelected, allSelected]);

  const toggleRow = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(selectables.map((p) => p.id)));

  const removeSelected = () => {
    const slugs = [...selected];
    const n = slugs.length;
    confirm(
      `Hide ${n} product${n === 1 ? "" : "s"} from the store? Order history referencing them stays intact.`,
      async () => {
        let done = 0;
        for (const slug of slugs) {
          try {
            await AdminApi.deactivateProduct(slug);
            done++;
          } catch {
            /* keep going so one failure doesn't strand the rest */
          }
        }
        notify(done === n
          ? `${n} product${n === 1 ? "" : "s"} hidden from the store.`
          : `${done} of ${n} products hidden — some failed, select them again to retry.`);
        setSelected(new Set());
        await refresh();
      }
    );
  };

  return (
    <div className="admin-page">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-text md:text-3xl">Products</h1>
          <p className="mt-1 text-text-muted">{rows ? `${rows.length} products in your store.` : "Loading…"}</p>
        </div>
        <button type="button" className="btn btn--brand" onClick={() => setEditing("new")}>
          <HugeiconsIcon icon={Add01Icon} size={18} strokeWidth={2.5} aria-hidden="true" />
          Add New Product
        </button>
      </div>

      {error && (
        <div className="mb-4 flex items-center justify-between rounded-xl bg-red-50 px-4 py-2.5 text-sm font-medium text-red-600">
          <span>{error}</span>
          <button type="button" onClick={() => refresh()} className="cursor-pointer font-bold underline">Retry</button>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-sm min-w-0 flex-grow">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products…"
            aria-label="Search products"
            className="w-full rounded-xl border border-border bg-input-bg px-4 py-2.5 text-sm text-text outline-none transition-colors placeholder:text-text-muted/70 focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </div>
        {selected.size > 0 && (
          <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 py-2 pl-4 pr-2 dark:border-red-500/40 dark:bg-red-500/10">
            <span className="text-sm font-semibold text-red-600 dark:text-red-300">
              {selected.size} selected
            </span>
            <button
              type="button"
              onClick={removeSelected}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 dark:bg-red-500/80 dark:hover:bg-red-500"
            >
              <HugeiconsIcon icon={Delete02Icon} size={15} strokeWidth={2.5} aria-hidden="true" />
              Delete selected
            </button>
          </div>
        )}
      </div>

      {/* admin-scroll: only this panel scrolls — the page stays put and the
          header row stays visible (sticky) while the rows scroll */}
      <div className="admin-scroll rounded-2xl border border-border">
        <table className="w-full min-w-[800px] text-center text-sm">
          {/* Balanced proportions + centered alignment keep the columns evenly
              spaced at every screen width instead of content-driven drift */}
          <colgroup>
            <col className="w-[5%]" />
            <col className="w-[11%]" />
            <col className="w-[30%]" />
            <col className="w-[15%]" />
            <col className="w-[15%]" />
            <col className="w-[24%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-surface-2 text-text-muted">
              <th className="px-4 py-3.5 font-semibold">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  disabled={selectables.length === 0}
                  onChange={toggleAll}
                  aria-label="Select all products"
                  className="h-4 w-4 cursor-pointer accent-brand-green disabled:cursor-not-allowed disabled:opacity-40"
                />
              </th>
              <th className="px-4 py-3.5 font-semibold">Image</th>
              <th className="px-4 py-3.5 font-semibold">Name</th>
              <th className="px-4 py-3.5 font-semibold">Price</th>
              <th className="px-4 py-3.5 font-semibold">Stock</th>
              <th className="px-4 py-3.5 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id} className={`border-b border-border last:border-0 hover:bg-surface-2/50 ${p.isActive === false ? "opacity-50" : ""}`}>
                <td className="px-4 py-3.5">
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    disabled={p.isActive === false}
                    onChange={() => toggleRow(p.id)}
                    aria-label={`Select "${p.name}"`}
                    className={`h-4 w-4 ${p.isActive === false ? "cursor-not-allowed opacity-40" : "cursor-pointer"} accent-brand-green`}
                  />
                </td>
                <td className="px-4 py-3.5">
                  <img src={p.img} alt="" loading="lazy" decoding="async" className="h-11 w-11 rounded-lg border border-border object-cover" />
                </td>
                <td className="px-4 py-3.5">
                  <div className="font-semibold text-text">{p.name}</div>
                  <div className="text-xs text-text-muted">{p.meta}</div>
                </td>
                <td className="px-4 py-3.5 font-semibold text-text">{inr(p.price)}</td>
                <td className="px-4 py-3.5">
                  <span
                    className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${
                      p.stock < LOW_STOCK_THRESHOLD
                        ? "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300"
                        : "bg-brand-soft-bg text-brand"
                    }`}
                  >
                    {p.stock} in stock
                  </span>
                </td>
                <td className="px-4 py-3.5">
                  <div className="flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(p)}
                      className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text transition-colors hover:border-brand hover:text-brand"
                    >
                      Edit
                    </button>
                    {p.isActive === false ? (
                      /* already hidden — offer the way back instead of a no-op delete */
                      <button
                        type="button"
                        onClick={() => show(p)}
                        className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft-bg"
                      >
                        Show
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => remove(p)}
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 dark:border-red-500/40 dark:text-red-300 dark:hover:bg-red-500/10"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && rows && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-text-muted">
                  {query ? `No products match “${query}”.` : "No products yet — add your first one."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <ProductForm
          initial={editing === "new" ? null : editing}
          saving={saving}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
