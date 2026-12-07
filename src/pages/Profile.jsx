import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Add01Icon,
  ArrowRight01Icon,
  Building02Icon,
  Cancel01Icon,
  Delete02Icon,
  Edit02Icon,
  Home02Icon,
  Location02Icon,
  ReceiptTextIcon,
  SmartPhone01Icon,
  StarIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "../components/common/controls";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { ProfileApi } from "../services/api";
import Seo from "../components/common/Seo";
import { useStore } from "../context/StoreContext";
import { inr } from "../utils/format";
import { OrdersApi, resolveImg } from "../services/api";
import { STATUS_TONE } from "../data/admin";

const initialsOf = (name) =>
  (name || "?")
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

const fmtDate = (d) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/* Guest sessions get a display-only profile stub */
const guestProfile = { name: "Guest", email: "—", phone: "—", address: null };

/* Address-book labels + their card iconography */
const LABELS = ["Home", "Office", "Other"];
const LABEL_ICON = { Home: Home02Icon, Office: Building02Icon, Other: Location02Icon };
const LABEL_TONE = {
  Home: "bg-brand-soft-bg text-brand",
  Office: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  Other: "bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300",
};

const IN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa",
  "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland",
  "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal",
];

const validatePhone = (v) => {
  if (!v?.trim()) return ""; // profile phone is optional
  const d = v.replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) ? "" : "Enter a valid 10-digit mobile number (6–9)";
};

/* Delivery phone for a saved address is mandatory — the courier calls it. */
const validateDeliveryPhone = (v) => {
  if (!v?.trim()) return "Phone number is required for delivery.";
  return validatePhone(v);
};

const validateAddressForm = (f) =>
  (f.line1.trim().length < 5 ? "Address must be at least 5 characters"
  : !f.city.trim() ? "City is required"
  : !f.state ? "Please select a state"
  : !/^[1-9]\d{5}$/.test(f.zip.trim()) ? "Enter a valid 6-digit PIN code"
  : "") || validateDeliveryPhone(f.phone);

function AddressForm({ initial, onSave, onCancel, saving, error }) {
  const [f, setF] = useState(initial);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const problem = validateAddressForm(f);

  return (
    <form
      className="mt-4 grid grid-cols-1 gap-3 rounded-2xl border border-border bg-surface-2/60 p-4 sm:grid-cols-2"
      onSubmit={(e) => { e.preventDefault(); if (!problem) onSave(f); }}
    >
      <div className="sm:col-span-2">
        <span className="field__label">Label</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Address label">
          {LABELS.map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setF((v) => ({ ...v, label: l }))}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 text-sm font-bold transition-all ${
                f.label === l ? "border-brand-green bg-brand-soft-bg text-brand" : "border-border text-text-muted hover:border-brand/40"
              }`}
              aria-pressed={f.label === l}
            >
              <HugeiconsIcon icon={LABEL_ICON[l]} size={15} strokeWidth={2} aria-hidden="true" />
              {l}
            </button>
          ))}
        </div>
      </div>

      <label className="field sm:col-span-2">
        <span className="field__label">Address (House no, Street, Area)</span>
        <input
          type="text"
          placeholder="12 Green Street, Anna Nagar"
          value={f.line1}
          onChange={set("line1")}
          autoFocus
        />
      </label>
      <label className="field">
        <span className="field__label">City</span>
        <input type="text" placeholder="Chennai" value={f.city} onChange={set("city")} />
      </label>
      <label className="field">
        <span className="field__label">PIN Code</span>
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          placeholder="600001"
          value={f.zip}
          onChange={set("zip")}
        />
      </label>
      <label className="field sm:col-span-2">
        <span className="field__label">Phone number for delivery</span>
        <input
          type="tel"
          inputMode="tel"
          placeholder="98765 43210"
          value={f.phone}
          onChange={set("phone")}
        />
        <span className="field__hint">The courier calls this number before delivering.</span>
      </label>
      <label className="field sm:col-span-2">
        <span className="field__label">State</span>
        <select value={f.state} onChange={set("state")}>
          <option value="">Select your state</option>
          {IN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>

      <label className="check sm:col-span-2">
        <input
          type="checkbox"
          checked={f.isDefault}
          onChange={(e) => setF((v) => ({ ...v, isDefault: e.target.checked }))}
        />
        <span>Make this my default delivery address</span>
      </label>

      {problem && <p className="sm:col-span-2 m-0 text-sm font-medium text-red-500">{problem}</p>}
      {error && <p className="sm:col-span-2 m-0 text-sm font-medium text-red-500">{error}</p>}

      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="brand" disabled={saving || problem} className="min-w-36">
          <HugeiconsIcon icon={Tick02Icon} size={16} strokeWidth={2} aria-hidden="true" />
          {saving ? "Saving…" : "Save address"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export default function Profile() {
  const { user, guest, isAuthed, logout, updateProfile, refresh } = useAuth();
  const { notify } = useToast();
  const { count, subtotal } = useStore();
  const navigate = useNavigate();
  const [orders, setOrders] = useState(null); // null = loading

  /* ----- personal info editing ----- */
  const [editing, setEditing] = useState(false);
  const [pform, setPform] = useState({ name: "", phone: "" });
  const [psaving, setPsaving] = useState(false);
  const [perr, setPerr] = useState("");

  /* ----- address book ----- */
  const [addrs, setAddrs] = useState(null); // null = loading
  const [addrForm, setAddrForm] = useState(null); // null | {initial, id?} inline card
  const [asaving, setAsaving] = useState(false);
  const [aerr, setAerr] = useState("");
  const [confirmDel, setConfirmDel] = useState(null); // address id awaiting confirm

  const loadAddresses = useCallback(() => {
    if (!isAuthed) { setAddrs([]); return; }
    ProfileApi.addresses()
      .then((a) => setAddrs(a))
      .catch((e) => { notify(e.message || "Couldn't load addresses."); setAddrs([]); });
  }, [isAuthed, notify]);

  useEffect(() => {
    if (!isAuthed) return;
    let alive = true;
    OrdersApi.mine()
      .then((data) => { if (alive) setOrders(data); })
      .catch(() => { if (alive) setOrders([]); });
    loadAddresses();
    return () => { alive = false; };
  }, [isAuthed, loadAddresses]);

  const profile = user || (guest ? guestProfile : null);

  if (!profile) {
    return (
      <div className="container page-block">
        <Seo title="My Profile" noindex path="/profile" />
        <div className="gate">
          <h1>You're not signed in</h1>
          <p>Login or continue as a guest to see your profile, addresses and orders.</p>
          <div className="gate__cta">
            <Link className="btn btn--dark" to="/login">Login</Link>
            <Link className="btn btn--brand" to="/register">Create account</Link>
          </div>
        </div>
      </div>
    );
  }

  /* ----- personal info handlers ----- */
  const startEdit = () => {
    setPform({ name: profile.name ?? "", phone: profile.phone ?? "" });
    setPerr("");
    setEditing(true);
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    const name = pform.name.trim();
    if (name.length < 2) { setPerr("Name must be at least 2 characters."); return; }
    const phoneErr = validatePhone(pform.phone);
    if (phoneErr) { setPerr(phoneErr); return; }

    setPsaving(true);
    setPerr("");
    try {
      await updateProfile(name, pform.phone.trim());
      setEditing(false);
      notify("Profile updated.");
    } catch (err) {
      setPerr(err.message || "Couldn't save your profile. Please try again.");
    } finally {
      setPsaving(false);
    }
  };

  /* ----- address book handlers ----- */
  const openAdd = () => {
    setAddrForm({
      initial: { label: "Home", line1: "", city: "", state: "", zip: "", phone: "", isDefault: (addrs ?? []).length === 0 },
      id: null,
    });
    setAerr("");
  };

  const openEdit = (a) => {
    setAddrForm({
      initial: { label: a.label, line1: a.line1, city: a.city, state: a.state, zip: a.zip, phone: a.phone ?? "", isDefault: a.isDefault },
      id: a.id,
    });
    setAerr("");
  };

  const saveAddress = async (f) => {
    setAsaving(true);
    setAerr("");
    try {
      const payload = {
        label: f.label,
        line1: f.line1.trim(),
        city: f.city.trim(),
        state: f.state,
        zip: f.zip.trim(),
        phone: f.phone.trim(),
        isDefault: f.isDefault,
      };
      if (addrForm.id) {
        await ProfileApi.updateAddress(addrForm.id, payload);
        notify("Address updated.");
      } else {
        await ProfileApi.addAddress(payload);
        notify("Address saved.");
      }
      setAddrForm(null);
      loadAddresses();
      if (f.isDefault) refresh(); // sidebar summary shows the default
    } catch (err) {
      setAerr(err.message || "Couldn't save the address. Please try again.");
    } finally {
      setAsaving(false);
    }
  };

  const removeAddress = async (id) => {
    setConfirmDel(null);
    try {
      await ProfileApi.deleteAddress(id);
      notify("Address removed.");
      loadAddresses();
      refresh();
    } catch (err) {
      notify(err.message || "Couldn't remove the address. Please try again.");
    }
  };

  const makeDefault = async (id) => {
    try {
      await ProfileApi.setDefaultAddress(id);
      loadAddresses();
      refresh();
      notify("Default address updated.");
    } catch (err) {
      notify(err.message || "Couldn't set the default address.");
    }
  };

  const recent = isAuthed ? (orders ?? []).slice(0, 3) : [];
  const ordersCount = orders?.length ?? 0;

  return (
    <div className="container page-block profile">
      <Seo title="My Profile" noindex path="/profile" />
      <aside className="profile__side panel">
        <span className="profile__avatar" aria-hidden="true">
          {profile.avatar ? (
            <img src={profile.avatar} alt="" className="h-full w-full rounded-full object-cover" />
          ) : (
            initialsOf(profile.name)
          )}
        </span>
        <h2>{profile.name}</h2>
        <p className="profile__email">{profile.email}</p>
        {guest && <span className="badge badge--muted">Guest session</span>}

        <div className="profile__actions">
          <Button variant="brand" onClick={() => navigate("/profile/orders")}>
            <HugeiconsIcon icon={ReceiptTextIcon} size={16} strokeWidth={2} aria-hidden="true" />
            Order History
          </Button>
          <Button variant="outline" onClick={() => { logout(); navigate("/"); }}>
            Log out
          </Button>
        </div>

        <ul className="profile__stats">
          <li><strong>{isAuthed ? ordersCount : "–"}</strong><span>Orders</span></li>
          <li><strong>{count}</strong><span>In basket</span></li>
          <li><strong>{inr(subtotal)}</strong><span>Basket</span></li>
        </ul>
      </aside>

      <div className="profile__main">
        <section className="panel">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="panel__title">Personal Information</h3>
            {!guest && !editing && (
              <Button variant="outline" onClick={startEdit} className="shrink-0">
                <HugeiconsIcon icon={Edit02Icon} size={15} strokeWidth={2} aria-hidden="true" />
                Edit
              </Button>
            )}
          </div>

          {!guest && editing ? (
            <form className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={saveProfile}>
              <label className="field">
                <span className="field__label">Full Name</span>
                <input
                  type="text"
                  value={pform.name}
                  onChange={(e) => setPform((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Your full name"
                  autoFocus
                />
              </label>
              <label className="field">
                <span className="field__label">Phone</span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={pform.phone}
                  onChange={(e) => setPform((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="98765 43210"
                />
              </label>
              <p className="sm:col-span-2 m-0 text-xs text-text-muted">
                Email ({profile.email}) is your sign-in identity and can't be changed here.
              </p>
              {perr && (
                <p className="sm:col-span-2 m-0 flex items-center gap-1.5 text-sm font-medium text-red-500" role="alert">
                  <HugeiconsIcon icon={Cancel01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                  {perr}
                </p>
              )}
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" variant="brand" disabled={psaving} className="min-w-32">
                  {psaving ? "Saving…" : "Save changes"}
                </Button>
                <Button type="button" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <dl className="rows">
              <div className="rows__row"><dt>Full Name</dt><dd>{profile.name}</dd></div>
              <div className="rows__row"><dt>Email</dt><dd>{profile.email}</dd></div>
              <div className="rows__row">
                <dt>Phone</dt>
                <dd>{profile.phone || <span className="text-text-muted">Not provided</span>}</dd>
              </div>
            </dl>
          )}
        </section>

        <section className="panel">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="panel__title">Address Book</h3>
            {!guest && !addrForm && (
              <Button variant="outline" onClick={openAdd} className="shrink-0">
                <HugeiconsIcon icon={Add01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                Add address
              </Button>
            )}
          </div>

          {guest ? (
            <p className="m-0 text-sm text-text-muted">
              Guest sessions don't store addresses. Create an account to save your delivery addresses.
            </p>
          ) : addrs === null ? (
            <div className="space-y-2" aria-hidden="true">
              <div className="h-16 w-full animate-pulse rounded-2xl bg-surface-2" />
              <div className="h-16 w-full animate-pulse rounded-2xl bg-surface-2" />
            </div>
          ) : (
            <>
              {addrForm && (
                <AddressForm
                  initial={addrForm.initial}
                  onSave={saveAddress}
                  onCancel={() => { setAddrForm(null); setAerr(""); }}
                  saving={asaving}
                  error={aerr}
                />
              )}

              {addrs.length === 0 && !addrForm ? (
                <p className="m-0 text-sm text-text-muted">
                  No addresses saved yet — click <strong>Add address</strong> to save one. Your default is
                  used automatically at checkout.
                </p>
              ) : (
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {addrs.map((a) => {
                    const Icon = LABEL_ICON[a.label] ?? Location02Icon;
                    return (
                      <li
                        key={a.id}
                        className={`relative rounded-2xl border-2 p-4 transition-colors ${
                          a.isDefault ? "border-brand-green/50 bg-brand-soft-bg/50" : "border-border bg-surface-2/40"
                        }`}
                      >
                        <div className="mb-2 flex items-center gap-2">
                          <span className={`grid h-7 w-7 place-items-center rounded-full ${LABEL_TONE[a.label] ?? LABEL_TONE.Other}`}>
                            <HugeiconsIcon icon={Icon} size={15} strokeWidth={2} aria-hidden="true" />
                          </span>
                          <strong className="text-sm">{a.label}</strong>
                          {a.isDefault && (
                            <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-brand-green px-2 py-0.5 text-[11px] font-bold text-white">
                              <HugeiconsIcon icon={StarIcon} size={11} strokeWidth={2.5} aria-hidden="true" />
                              Default
                            </span>
                          )}
                        </div>
                        <address className="not-italic text-sm leading-relaxed text-text-muted">
                          {a.line1},<br />
                          {a.city}, {a.state} — {a.zip}
                        </address>
                        {a.phone && (
                          <p className="m-0 mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-text">
                            <HugeiconsIcon icon={SmartPhone01Icon} size={13} strokeWidth={2} aria-hidden="true" />
                            {a.phone.replace(/(\d{5})(\d{5})/, "$1 $2")}
                            <span className="font-normal text-text-muted">· delivery contact</span>
                          </p>
                        )}

                        {!addrForm || addrForm.id !== a.id ? (
                          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                            {!a.isDefault && (
                              <button
                                type="button"
                                onClick={() => makeDefault(a.id)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold transition-colors hover:border-brand hover:text-brand"
                              >
                                <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={2} aria-hidden="true" />
                                Set default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEdit(a)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold transition-colors hover:border-brand hover:text-brand"
                            >
                              <HugeiconsIcon icon={Edit02Icon} size={13} strokeWidth={2} aria-hidden="true" />
                              Edit
                            </button>
                            {confirmDel === a.id ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => removeAddress(a.id)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white"
                                >
                                  <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={2.5} aria-hidden="true" />
                                  Delete for sure
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDel(null)}
                                  className="cursor-pointer text-xs font-semibold text-text-muted hover:text-text"
                                >
                                  Keep
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDel(a.id)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-red-500 transition-colors hover:border-red-400"
                              >
                                <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={2.5} aria-hidden="true" />
                                Delete
                              </button>
                            )}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </section>

        <section className="panel">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="panel__title">Recent Orders</h3>
            {isAuthed && (
              <Link to="/profile/orders" className="link-green inline-flex items-center gap-1.5 text-sm font-semibold">
                View all
                <HugeiconsIcon icon={ArrowRight01Icon} size={15} strokeWidth={2} aria-hidden="true" />
              </Link>
            )}
          </div>

          {!isAuthed ? (
            <p className="m-0 text-sm text-text-muted">
              Guest orders aren't linked to an account — place your next order after login to build history.
            </p>
          ) : orders === null ? (
            <div className="space-y-2" aria-hidden="true">
              <div className="h-4 w-full animate-pulse rounded bg-surface-2" />
              <div className="h-4 w-2/3 animate-pulse rounded bg-surface-2" />
            </div>
          ) : recent.length === 0 ? (
            <p className="m-0 text-sm text-text-muted">No orders yet — <Link className="link-green" to="/products">start shopping</Link>.</p>
          ) : (
            <ul className="orders">
              {recent.map((o) => (
                <li key={o.id}>
                  <Link className="order" to="/profile/orders" title="Open order history">
                    <span className="order__thumbs" aria-hidden="true">
                      {o.items.slice(0, 3).map((it) => (
                        <img key={`${o.id}-${it.id}`} src={resolveImg(it.image)} alt="" loading="lazy" decoding="async" />
                      ))}
                    </span>
                    <span className="order__meta">
                      <strong>{o.id}</strong>
                      <span className="muted order__sub">
                        {fmtDate(o.date)} · {o.items.length} {o.items.length > 1 ? "items" : "item"}
                        {o.items.length === 1 ? ` · ${o.items[0].name}` : ""}
                      </span>
                    </span>
                    <span className="order__right">
                      <strong>{inr(o.total)}</strong>
                      <span className={`pill ${STATUS_TONE[o.status] ?? ""}`}>{o.status}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {isAuthed && recent.length > 0 && (
            <p className="m-0 mt-3 text-xs text-text-muted">
              Click any order to view details, invoices, and reorder.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
