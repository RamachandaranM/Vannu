import { useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ImagePlusIcon, LoaderCircleIcon } from "@hugeicons/core-free-icons";
import { AdminApi, resolveImg } from "../../services/api";

const TAG_OPTIONS = ["", "Bestseller", "New", "Value", "Limited"];
const CATEGORY_OPTIONS = ["Fruit", "Vegetable", "Blends"];

const slugify = (name) =>
  name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

export default function ProductForm({ initial, saving, onSave, onClose }) {
  const isNew = !initial;

  const [form, setForm] = useState({
    slug: initial?.slug ?? "",
    name: initial?.name ?? "",
    price: initial?.price ?? "",
    mrp: initial?.mrp ?? "",
    stock: initial?.stock ?? "",
    meta: initial?.meta ?? "",
    tag: initial?.tag ?? "",
    category: initial?.category ?? "Fruit",
    image: initial?.image ?? "",          // "/assets/…" (bundled) or "/uploads/…" (uploaded)
    shortDesc: initial?.shortDesc ?? "",
    description: initial?.description ?? "",
    ingredients: initial?.ingredients ?? "", // one per line
    isActive: initial?.isActive ?? true,
  });
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const fileRef = useRef(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  /* Auto-slug while typing a name on new products */
  const onName = (e) => {
    const name = e.target.value;
    setForm((f) => ({ ...f, name, slug: isNew ? slugify(name) : f.slug }));
  };

  /* "Select image from local files" — uploads to the API and stores the
     returned /uploads path on the product. */
  const pickImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      const { url } = await AdminApi.uploadImage(file);
      setForm((f) => ({ ...f, image: url }));
    } catch (err) {
      setUploadError(err.message || "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const valid = form.name.trim() && Number(form.price) > 0 && form.image;

  const save = async (e) => {
    e.preventDefault();
    if (!valid || saving) return;
    try {
      await onSave(form);
    } catch {
      /* parent keeps the drawer open and shows the reason */
    }
  };

  return (
    <>
      <div className="overlay show" onClick={onClose} aria-hidden="true" />
      <aside className="drawer drawer--form open" role="dialog" aria-modal="true" aria-label={isNew ? "Add product" : "Edit product"}>
        <div className="drawer__head">
          <h2>{isNew ? "Add New Product" : "Edit Product"}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="drawer__close">✕</button>
        </div>

        <form onSubmit={save} className="drawer__body">
          {/* Image picker — local files */}
          <div className="flex items-start gap-4">
            <img
              src={form.image ? resolveImg(form.image) : resolveImg(null)}
              alt="Preview"
              className="h-16 w-16 flex-none rounded-xl border border-border bg-surface-2 object-cover"
            />
            <div className="flex-1 space-y-2">
              <label className="field__label">Product image</label>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={pickImage}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="btn btn--outline btn--sm w-full justify-center"
              >
                {uploading ? (
                  <>
                    <HugeiconsIcon icon={LoaderCircleIcon} size={15} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                    Uploading…
                  </>
                ) : (
                  <>
                    <HugeiconsIcon icon={ImagePlusIcon} size={15} strokeWidth={2} aria-hidden="true" />
                    Choose from local files
                  </>
                )}
              </button>
              <p className="m-0 text-xs text-text-muted">JPG, PNG or WebP · max 5 MB</p>
              {uploadError && (
                <p className="m-0 flex items-center gap-1.5 text-xs font-medium text-red-500" role="alert">
                  {uploadError}
                </p>
              )}
            </div>
          </div>

          <label className="field">
            <span className="field__label">Product Name</span>
            <input value={form.name} onChange={onName} required placeholder="Banana Powder" />
          </label>

          {isNew && (
            <label className="field">
              <span className="field__label">URL Slug</span>
              <input value={form.slug} onChange={set("slug")} required placeholder="banana-powder" />
              <span className="field__hint">Drives the product URL — lowercase, hyphenated.</span>
            </label>
          )}

          <div className="form-grid">
            <label className="field">
              <span className="field__label">Price (₹)</span>
              <input type="number" min="0" step="0.01" value={form.price} onChange={set("price")} required placeholder="299.99" />
            </label>
            <label className="field">
              <span className="field__label">MRP (₹)</span>
              <input type="number" min="0" step="0.01" value={form.mrp} onChange={set("mrp")} placeholder="349.99" />
            </label>
          </div>

          <div className="form-grid">
            <label className="field">
              <span className="field__label">Stock</span>
              <input type="number" min="0" value={form.stock} onChange={set("stock")} required placeholder="50" />
            </label>
            <label className="field">
              <span className="field__label">Tag</span>
              <select value={form.tag} onChange={set("tag")}>
                {TAG_OPTIONS.map((t) => (
                  <option key={t} value={t}>{t || "None"}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="field">
            <span className="field__label">Category</span>
            <select value={form.category} onChange={set("category")}>
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field__label">Meta line</span>
            <input value={form.meta} onChange={set("meta")} placeholder="200g · Raw · No added sugar" />
          </label>

          <label className="field">
            <span className="field__label">Short description</span>
            <textarea rows={2} value={form.shortDesc} onChange={set("shortDesc")} placeholder="One or two lines shown on the product page." />
          </label>

          <label className="field">
            <span className="field__label">Full description</span>
            <textarea rows={4} value={form.description} onChange={set("description")} placeholder="Full product story for the description tab." />
          </label>

          <label className="field">
            <span className="field__label">Ingredients</span>
            <textarea rows={4} value={form.ingredients} onChange={set("ingredients")} placeholder="One ingredient per line" />
            <span className="field__hint">Each line becomes a bullet on the product page.</span>
          </label>

          <div className="sticky bottom-0 -mx-6 mt-2 flex gap-3 border-t border-border bg-surface px-6 py-4">
            <button type="submit" disabled={!valid || saving} className="btn btn--brand flex-1 disabled:opacity-40">
              {saving && <HugeiconsIcon icon={LoaderCircleIcon} size={15} strokeWidth={2} className="animate-spin" aria-hidden="true" />}
              {isNew ? "Add Product" : "Save Changes"}
            </button>
            <button type="button" onClick={onClose} className="btn btn--outline flex-1">Cancel</button>
          </div>
        </form>
      </aside>
    </>
  );
}
