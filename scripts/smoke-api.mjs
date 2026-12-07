/* End-to-end API smoke test (dev only):  node scripts/smoke-api.mjs
   Mirrors the SPA envelope (AES-256-GCM, {iv,data} / {ts,body}) using node:crypto.
   Covers: health, catalog, logins + registration, online-only ordering
   (COD rejection, server-computed totals, stock decrement, cancel + restock,
   validation walls), verified-buyer reviews (text + optional video,
   purchase/duplicate walls), Razorpay 503 honesty, admin operations + image
   upload, role/ownership walls.
   Order-lifecycle sections need a FRESH database AND configured Razorpay keys;
   without keys they are skipped after asserting the honest 503. */

import { readFileSync, writeFileSync } from "node:fs";
import crypto from "node:crypto";

const BASE = "http://localhost:5201";
const ENVELOPE = "application/vnd.vannu.envelope+json";
const parseJsonc = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,\s*([}\]])/g, "$1"));
const settings = parseJsonc(readFileSync("backend/Vannu.Api/appsettings.Development.json", "utf8"));
const KEY = Buffer.from(settings["Crypto"].AesKey, "base64");

// Start from a clean email log so we can parse the issued code out of it
// (the API no longer echoes devCode to the client — production-safe).
try { writeFileSync("backend/Vannu.Api/otp-dev.log", ""); } catch { /* ignore */ }

let failures = 0;
const ok = (cond, label, extra = "") => {
  if (cond) {
    console.log(`PASS ${label}`);
  } else {
    failures++;
    console.log(`FAIL ${label} ${extra}`);
  }
};

const encryptJson = (obj) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify({ ts: Date.now(), body: obj }))), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString("base64"), data: Buffer.concat([ct, c.getAuthTag()]).toString("base64") });
};

const decryptEnvelope = (raw) => {
  const { iv, data } = JSON.parse(raw);
  const buf = Buffer.from(data, "base64");
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(0, buf.length - 16);
  const d = crypto.createDecipheriv("aes-256-gcm", KEY, Buffer.from(iv, "base64"));
  d.setAuthTag(tag);
  const plain = Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  return JSON.parse(plain).body;
};

const call = async (path, { method = "GET", body, token, encrypted = false } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (payload !== undefined) {
    if (encrypted) {
      headers["Content-Type"] = ENVELOPE;
      payload = encryptJson(body);
    } else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  let json = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes(ENVELOPE)) json = decryptEnvelope(await res.text());
  else if (ct.includes("application/json")) json = await res.json();
  return { status: res.status, json, headers: res.headers };
};

const ADDRESS = (line1, city, state, zip) => ({
  deliveryLine1: line1, deliveryCity: city, deliveryState: state, deliveryZip: zip,
  billingLine1: line1, billingCity: city, billingState: state, billingZip: zip,
});

/* ---------- 1. health + public catalog ---------- */
{
  const health = await call("/api/health");
  ok(health.status === 200, "health endpoint", `status=${health.status}`);
  ok(health.headers.get("x-content-type-options") === "nosniff" &&
     health.headers.get("x-frame-options") === "DENY" &&
     (health.headers.get("content-security-policy") ?? "").includes("default-src 'none'"),
    "security headers present", JSON.stringify(Object.fromEntries(health.headers)));
  ok(!health.headers.get("server"), "Kestrel server header hidden", health.headers.get("server") ?? "");

  const ready = await call("/api/health/ready");
  ok(ready.status === 200 && ready.json?.status === "ready", "database readiness endpoint", `status=${ready.status}`);

  const store = await call("/api/store/config");
  ok(store.status === 200 && store.json?.name === "Vannu" && typeof store.json?.gstRate === "number",
    "public store config", JSON.stringify(store.json));

  const { status, json } = await call("/api/products");
  ok(status === 200 && Array.isArray(json) && json.length === 4, "products list (4 active)", `status=${status} n=${json?.length}`);
  ok(json?.every?.((p) => typeof p.slug === "string" && p.stock !== undefined), "list rows include slug+stock");
  const { status: ds, json: d } = await call("/api/products/banana");
  ok(ds === 200 && (d?.nutrition?.length ?? 0) >= 5 && (d?.ingredients?.length ?? 0) >= 3 && d?.stock !== undefined, "banana detail nutrition/ingredients/stock", `status=${ds}`);
  const { status: fs, json: f } = await call("/api/products?filter=Fruit");
  ok(fs === 200 && f?.length === 4 && f.some((p) => p.slug === "banana-family"), "category filter server-side", JSON.stringify(f?.map?.((p) => p.slug)));
  const ghost = await call("/api/products/does-not-exist");
  ok(ghost.status === 404, "unknown product slug 404", `status=${ghost.status}`);
}

/* ---------- 2. logins + registration (envelope) ---------- */
const admin = await call("/api/auth/login", { method: "POST", body: { email: "admin@vannu.in", password: "Admin@123" }, encrypted: true });
ok(admin.status === 200 && admin.json?.user?.role === "Admin", "admin login envelope", JSON.stringify(admin.json?.user ?? admin));

const kavya = await call("/api/auth/login", { method: "POST", body: { email: "kavya@test.in", password: "Kavya@123" }, encrypted: true });
ok(kavya.status === 200 && kavya.json?.user?.role === "Customer", "customer login envelope");

const meera = await call("/api/auth/login", { method: "POST", body: { email: "meera@test.in", password: "Meera@123" }, encrypted: true });
ok(meera.status === 200 && meera.json?.user?.role === "Customer", "second customer login envelope");

const badLogin = await call("/api/auth/login", { method: "POST", body: { email: "kavya@test.in", password: "wrong" }, encrypted: true });
ok(badLogin.status === 401, "wrong password rejected", `status=${badLogin.status} msg=${badLogin.json?.message}`);

const stamp = Date.now();
const regEmail = `rama${stamp}@smoke.test`;

/* Registration creates a pending account and emails a code — no session yet. */
const freshUser = await call("/api/auth/register", {
  method: "POST", encrypted: true,
  body: { name: "Rama Smoke", email: regEmail, password: "Rama@123" },
});
ok(freshUser.status === 200 && freshUser.json?.requiresVerification === true && freshUser.json?.email === regEmail,
  "register creates a pending account", JSON.stringify(freshUser.json));
ok(!freshUser.json?.token, "register does not return a session before verification");

/* Unverified login is refused with a flag the SPA uses to open the OTP screen. */
const loginBeforeVerify = await call("/api/auth/login", {
  method: "POST", encrypted: true,
  body: { email: regEmail, password: "Rama@123" },
});
ok(loginBeforeVerify.status === 403 && loginBeforeVerify.json?.requiresVerification === true,
  "unverified login blocked", `status=${loginBeforeVerify.status}`);

/* SMTP is unconfigured in the smoke environment, so the code lands in otp-dev.log. */
const fs = await import("node:fs");
const regLog = fs.readFileSync("backend/Vannu.Api/otp-dev.log", "utf8");
const regCode = [...regLog.matchAll(/font-size:34px[^>]*>(\d{6})</g)].at(-1);
ok(!!regCode, "registration code written to otp-dev.log", regCode?.[1] ?? "no code found");

const verified = await call("/api/auth/verify-otp", {
  method: "POST", encrypted: true,
  body: { email: regEmail, code: regCode?.[1] },
});
ok(verified.status === 200 && !!verified.json?.token && verified.json?.user?.email === regEmail,
  "OTP verification returns a session", JSON.stringify(verified.json?.user ?? verified));

/* A consumed code must never become a permanent back door. */
const replay = await call("/api/auth/verify-otp", {
  method: "POST", encrypted: true,
  body: { email: regEmail, code: regCode?.[1] },
});
ok(replay.status === 400, "consumed OTP cannot be replayed", `status=${replay.status}`);

const dup = await call("/api/auth/register", {
  method: "POST", encrypted: true,
  body: { name: "Dup", email: "kavya@test.in", password: "Dup@1234" },
});
ok(dup.status === 409, "duplicate email registration rejected", `status=${dup.status}`);

const shortPw = await call("/api/auth/register", {
  method: "POST", encrypted: true,
  body: { name: "Shorty", email: `short${stamp}@smoke.test`, password: "123" },
});
ok(shortPw.status === 400, "weak password registration rejected", `status=${shortPw.status}`);

const loginAfterReg = await call("/api/auth/login", {
  method: "POST", encrypted: true,
  body: { email: regEmail, password: "Rama@123" },
});
ok(loginAfterReg.status === 200 && !!loginAfterReg.json?.token, "login works after verification", `status=${loginAfterReg.status}`);

/* Resend endpoint is still reachable (no-op for verified accounts). */
const unknownResend = await call("/api/auth/resend-otp", { method: "POST", encrypted: true, body: { email: `ghost${stamp}@smoke.test` } });
ok(unknownResend.status === 200 && unknownResend.json?.sent === true, "resend for unknown email reads as sent (no probing)", `status=${unknownResend.status}`);

const adminToken = admin.json.token;
const kavyaToken = kavya.json.token;
const meeraToken = meera.json.token;

const me = await call("/api/auth/me", { token: kavyaToken });
ok(me.status === 200 && typeof me.json?.id === "number" && (me.json?.address === null || typeof me.json?.address === "string"), "auth/me returns UserDto with string|null address", JSON.stringify(me.json));

/* ---------- 2b. profile editing + address book ---------- */
{
  const badName = await call("/api/profile", { method: "PUT", encrypted: true,token: loginAfterReg.json.token, body: { name: "A", phone: "" } });
  ok(badName.status === 400, "profile update rejects 1-char name", `status=${badName.status}`);
  const badPhone = await call("/api/profile", { method: "PUT", encrypted: true, token: loginAfterReg.json.token, body: { name: "Rama Smoke", phone: "12345" } });
  ok(badPhone.status === 400, "profile update rejects junk phone", `status=${badPhone.status}`);
  const prof = await call("/api/profile", { method: "PUT", encrypted: true, token: loginAfterReg.json.token, body: { name: "Rama Smoke New", phone: "98765 43210" } });
  ok(prof.status === 200 && prof.json?.name === "Rama Smoke New" && prof.json?.phone === "9876543210", "profile update applies (name+normalized phone)", JSON.stringify(prof.json));

  const anonAddr = await call("/api/profile/addresses");
  ok(anonAddr.status === 401, "address book needs auth", `status=${anonAddr.status}`);

  const first = await call("/api/profile/addresses", {
    method: "POST", encrypted: true, token: loginAfterReg.json.token,
    body: { label: "Home", line1: "12, Smoke Street", city: "Chennai", state: "Tamil Nadu", zip: "600001", phone: "98765 43210", isDefault: false },
  });
  ok(first.status === 201 && first.json?.isDefault === true && first.json?.phone === "9876543210", "first address auto-default (+normalized delivery phone)", JSON.stringify(first.json));
  const homeId = first.json?.id;

  const office = await call("/api/profile/addresses", {
    method: "POST", encrypted: true, token: loginAfterReg.json.token,
    body: { label: "Office", line1: "9, Work Avenue", city: "Bengaluru", state: "Karnataka", zip: "560038", phone: "+91 97401 22004", isDefault: false },
  });
  ok(office.status === 201 && office.json?.isDefault === false && office.json?.phone === "9740122004", "second address not default (91-prefixed phone normalized)", JSON.stringify(office.json));
  const officeId = office.json?.id;

  const noPhone = await call("/api/profile/addresses", {
    method: "POST", encrypted: true, token: loginAfterReg.json.token,
    body: { label: "Other", line1: "5, Phoneless Road", city: "Pune", state: "Maharashtra", zip: "411001", phone: "", isDefault: false },
  });
  ok(noPhone.status === 400 && /10-digit/i.test(noPhone.json?.message ?? ""), "address add requires a delivery phone", `status=${noPhone.status} msg=${noPhone.json?.message}`);

  const list = await call("/api/profile/addresses", { token: loginAfterReg.json.token });
  ok(list.status === 200 && list.json?.length === 2 && list.json[0]?.id === homeId, "address list ordered default-first", JSON.stringify(list.json?.map?.(a => [a.label, a.isDefault])));

  const badZip = await call("/api/profile/addresses", {
    method: "POST", encrypted: true, token: loginAfterReg.json.token,
    body: { label: "Other", line1: "5, Zipless Road", city: "Pune", state: "Maharashtra", zip: "12", isDefault: false },
  });
  ok(badZip.status === 400, "address add rejects bad PIN", `status=${badZip.status}`);
  const badLabel = await call("/api/profile/addresses", {
    method: "POST", encrypted: true, token: loginAfterReg.json.token,
    body: { label: "Castle", line1: "5, Mislabeled Road", city: "Pune", state: "Maharashtra", zip: "411001", isDefault: false },
  });
  ok(badLabel.status === 400, "address add rejects unknown label", `status=${badLabel.status}`);

  const switched = await call(`/api/profile/addresses/${officeId}/default`, { method: "PUT", token: loginAfterReg.json.token });
  ok(switched.status === 200, "set-default endpoint");
  const afterSwitch = await call("/api/profile/addresses", { token: loginAfterReg.json.token });
  ok(afterSwitch.json?.find(a => a.id === officeId)?.isDefault === true && afterSwitch.json?.find(a => a.id === homeId)?.isDefault === false, "default switched exclusively", JSON.stringify(afterSwitch.json?.map?.(a => [a.id, a.isDefault])));

  const edited = await call(`/api/profile/addresses/${homeId}`, {
    method: "PUT", encrypted: true, token: loginAfterReg.json.token,
    body: { label: "Home", line1: "12, Renovated Street", city: "Chennai", state: "Tamil Nadu", zip: "600001", phone: "9123456780", isDefault: false },
  });
  ok(edited.status === 200 && edited.json?.line1 === "12, Renovated Street" && edited.json?.phone === "9123456780", "address edit applies (incl. phone)", JSON.stringify(edited.json));

  const foreign = await call(`/api/profile/addresses/${homeId}`, {
    method: "DELETE", token: kavyaToken,
  });
  ok(foreign.status === 404, "addresses are private to their owner", `status=${foreign.status}`);

  const removed = await call(`/api/profile/addresses/${officeId}`, { method: "DELETE", token: loginAfterReg.json.token });
  ok(removed.status === 204, "address delete");
  const afterDelete = await call("/api/profile/addresses", { token: loginAfterReg.json.token });
  ok(afterDelete.json?.length === 1 && afterDelete.json[0]?.isDefault === true, "remaining address promoted to default", JSON.stringify(afterDelete.json));
}

/* ---------- 3. members-only ordering (online payment only) ---------- */
const anonPlace = await call("/api/orders", {
  method: "POST", encrypted: true,
  body: {
    name: "Ravi Kumar", email: "ravi@example.com", phone: "9876543210",
    paymentMethod: "UPI", ...ADDRESS("12, Green Street", "Chennai", "Tamil Nadu", "600001"),
    items: [{ slug: "banana", qty: 2 }, { slug: "sugarcane", qty: 1 }],
  },
});
ok(anonPlace.status === 401, "anonymous order rejected (buying needs an account)", `status=${anonPlace.status}`);

/* Cash on Delivery was removed — the API must refuse it outright. */
const codPlace = await call("/api/orders", {
  method: "POST", token: kavyaToken, encrypted: true,
  body: {
    name: "Kavya R", email: "kavya@test.in", phone: "9740122004",
    paymentMethod: "COD", ...ADDRESS("44, 2nd Cross", "Bengaluru", "Karnataka", "560038"),
    items: [{ slug: "banana-premium", qty: 1 }],
  },
});
ok(codPlace.status === 400 && /payment method/i.test(codPlace.json?.message ?? ""),
  "COD rejected — online payment only", `status=${codPlace.status} msg=${codPlace.json?.message}`);

const stockBefore = async (slug) => (await call(`/api/products/${slug}`)).json?.stock;
const premiumBefore = await stockBefore("banana-premium");
const familyBefore = await stockBefore("banana-family");

/* Admin product helper is reused by the image-upload section. */
const putProduct = (stock) => call("/api/admin/products/banana-family", {
  method: "PUT", token: adminToken,
  body: {
    slug: "banana-family", name: "Banana Family Pack", meta: "1kg · Best value", tag: "Bestseller",
    category: "Fruit", price: 999.99, mrp: 1199.99, image: "/assets/bananapowder_ad.jpg",
    shortDesc: "Our 1kg family pack - the best value per gram. Perfect for daily smoothies, baking and the whole family.",
    description: "The Banana Family Pack is our largest size at 1kg, offering the best value per gram for households that use banana powder daily. Same stone-ground Elakki quality, packed in a resealable family-sized pouch.",
    ingredients: "100% ripe banana (Musa acuminata)\nNo added sugar\nNo preservatives or additives\nNo maltodextrin or anti-caking agents\nGluten-free & vegan",
    stock, isActive: true,
  },
});

/* With placeholder keys the gateway refuses the order with an honest 503 and
   leaves no orphan row. With real keys it succeeds and the lifecycle tests run. */
const customerOrderKey = `smoke-${stamp}-kavya`;
const customerOrderBody = {
  name: "Kavya R", email: "kavya@test.in", phone: "9740122004",
  paymentMethod: "UPI", ...ADDRESS("44, 2nd Cross", "Bengaluru", "Karnataka", "560038"),
  items: [{ slug: "banana-premium", qty: 1 }],
  idempotencyKey: customerOrderKey,
};
const online = await call("/api/orders", {
  method: "POST", token: kavyaToken, encrypted: true,
  body: customerOrderBody,
});
const gatewayReady = online.status === 200;
ok(gatewayReady || online.status === 503,
  "online order placed or refused (gateway not configured)", `status=${online.status} msg=${online.json?.message}`);

if (!gatewayReady) {
  console.log("SKIP order lifecycle, stock, reviews and admin-order tests — configure Razorpay keys to run them.");
} else {
  const custOrder = online;
  ok(/^VN-\d{4}$/.test(custOrder.json?.ref ?? ""), "customer online order", JSON.stringify(custOrder.json));
  /* 599.99 → above free-ship threshold → total 599.99 (no COD fee). */
  ok(custOrder.json?.total === 599.99, "customer order server-computed total", `total=${custOrder.json?.total}`);
  ok(custOrder.json?.paymentMethod === "UPI", "customer order paymentMethod UPI");

  /* Retrying the same submission must return the original order, not a second
     reservation or a second gateway order. */
  const replay = await call("/api/orders", {
    method: "POST", token: kavyaToken, encrypted: true,
    body: customerOrderBody,
  });
  ok(replay.status === 200 && replay.json?.ref === custOrder.json?.ref,
    "idempotent order replay returns the original ref", JSON.stringify(replay.json));
  ok((await stockBefore("banana-premium")) === premiumBefore - 1,
    "idempotent replay does not reserve stock twice", `now=${await stockBefore("banana-premium")}`);

  const meeraOrder = await call("/api/orders", {
    method: "POST", token: meeraToken, encrypted: true,
    body: {
      name: "Meera Nair", email: "meera@test.in", phone: "9880044220",
      paymentMethod: "UPI", ...ADDRESS("7, Palm Avenue", "Kochi", "Kerala", "682001"),
      items: [{ slug: "banana-family", qty: 1 }],
    },
  });
  ok(meeraOrder.status === 200 && meeraOrder.json?.total === 999.99,
    "second customer order total (999.99, no COD fee)", `total=${meeraOrder.json?.total}`);

  /* stock decremented exactly once per unit */
  ok((await stockBefore("banana-premium")) === premiumBefore - 1, "stock decremented after order", `now=${await stockBefore("banana-premium")}`);
  ok((await stockBefore("banana-family")) === familyBefore - 1, "stock decremented for second customer", `now=${await stockBefore("banana-family")}`);

  /* validation walls */
  const walls = [
    [{ slug: "banana-premium", qty: 0 }, 400, "qty 0 rejected"],
    [{ slug: "banana-premium", qty: 21 }, 400, "qty 21 rejected"],
    [{ slug: "ghost-powder", qty: 1 }, 400, "unknown product rejected"],
  ];
  for (const [items, expect, label] of walls) {
    const r = await call("/api/orders", {
      method: "POST", token: kavyaToken, encrypted: true,
      body: { name: "K", email: "k@t.in", phone: "9740122004", paymentMethod: "UPI", ...ADDRESS("44, 2nd Cross", "Bengaluru", "Karnataka", "560038"), items },
    });
    ok(r.status === expect, label, `status=${r.status} msg=${r.json?.message}`);
  }
  const emptyOrder = await call("/api/orders", {
    method: "POST", token: kavyaToken, body: {}, encrypted: true,
  });
  ok(emptyOrder.status === 400, "empty order rejected", `status=${emptyOrder.status}`);

  /* admin can lower stock → stock-insufficient wall → restore */
  await putProduct(5);
  const overStock = await call("/api/orders", {
    method: "POST", token: kavyaToken, encrypted: true,
    body: {
      name: "Kavya R", email: "kavya@test.in", phone: "9740122004",
      paymentMethod: "UPI", ...ADDRESS("44, 2nd Cross", "Bengaluru", "Karnataka", "560038"),
      items: [{ slug: "banana-family", qty: 6 }],
    },
  });
  ok(overStock.status === 400 && (overStock.json?.message ?? "").includes("Only 5"), "stock-insufficient order rejected", `status=${overStock.status} msg=${overStock.json?.message}`);
  await putProduct(20);

  /* ---------- 4. my orders + admin visibility ---------- */
  const mine = await call("/api/orders", { token: kavyaToken });
  ok(mine.status === 200 && mine.json?.length === 1 && mine.json[0].items[0].id === "banana-premium", "customer sees only own orders", JSON.stringify(mine.json?.map?.(o => o.id)));
  ok(mine.json?.every?.((o) => o.billing?.city && o.delivery?.city && o.total !== undefined && o.status), "order dto shape complete");

  const allOrders = await call("/api/admin/orders", { token: adminToken });
  ok(allOrders.status === 200 && allOrders.json?.length === 2, "admin sees all customer orders", `n=${allOrders.json?.length}`);
  const meeraRow = allOrders.json?.find((o) => o.id === meeraOrder.json?.ref);
  ok(Boolean(meeraRow) && meeraRow.customer === "Meera Nair" && meeraRow.email === "meera@test.in", "contact snapshot in admin table");

  /* ---------- 5. status transitions + cancel/restock ---------- */
  const shipped = await call(`/api/admin/orders/${meeraOrder.json?.ref}/status`, { method: "PATCH", token: adminToken, body: { status: "Shipped" } });
  ok(shipped.status === 200 && shipped.json?.status === "Shipped", "admin updates status");

  const backward = await call(`/api/admin/orders/${meeraOrder.json?.ref}/status`, { method: "PATCH", token: adminToken, body: { status: "Processing" } });
  ok(backward.status === 400, "backward status transition rejected", `status=${backward.status} msg=${backward.json?.message}`);

  const sameStatus = await call(`/api/admin/orders/${meeraOrder.json?.ref}/status`, { method: "PATCH", token: adminToken, body: { status: "Shipped" } });
  ok(sameStatus.status === 200 && sameStatus.json?.status === "Shipped", "same-status update is a no-op");

  const badStatus = await call(`/api/admin/orders/${meeraOrder.json?.ref}/status`, { method: "PATCH", token: adminToken, body: { status: "On the moon" } });
  ok(badStatus.status === 400, "invalid status rejected", `status=${badStatus.status}`);

  const lateCancel = await call(`/api/orders/${meeraOrder.json?.ref}/cancel`, { method: "POST", token: meeraToken });
  ok(lateCancel.status === 400, "shipped order cannot be cancelled", `status=${lateCancel.status}`);

  /* ---------- 5b. verified-buyer reviews (text + optional video) ---------- */
  {
    const anonStatus = await call("/api/products/banana-premium/reviews/mine");
    ok(anonStatus.status === 401, "anonymous review status blocked", `status=${anonStatus.status}`);

    const anonCreate = await call("/api/products/banana-premium/reviews", {
      method: "POST", body: { stars: 5, text: "No account" },
    });
    ok(anonCreate.status === 401, "anonymous review create blocked", `status=${anonCreate.status}`);

    const status = await call("/api/products/banana-premium/reviews/mine", { token: kavyaToken });
    ok(status.status === 200 && status.json?.purchased === true && status.json?.review === null, "buyer can review their purchase", JSON.stringify(status.json));

    const notBought = await call("/api/products/banana-family/reviews/mine", { token: kavyaToken });
    ok(notBought.status === 200 && notBought.json?.purchased === false, "non-buyer flagged as not purchased", JSON.stringify(notBought.json));

    const wall = async (body, label) => {
      const r = await call("/api/products/banana-premium/reviews", { method: "POST", token: kavyaToken, body });
      ok(r.status === 400, label, `status=${r.status} msg=${r.json?.message}`);
    };
    await wall({ stars: 0, text: "x" }, "0-star review rejected");
    await wall({ stars: 6, text: "x" }, "6-star review rejected");
    await wall({ stars: 5, text: "   " }, "empty review text rejected");
    await wall({ stars: 5, text: "Nice", videoUrl: "/uploads/videos/nope.exe" }, "foreign video reference rejected");

    const notBoughtPost = await call("/api/products/banana-family/reviews", {
      method: "POST", token: kavyaToken, body: { stars: 5, text: "Didn't buy this" },
    });
    ok(notBoughtPost.status === 403 && /buy/i.test(notBoughtPost.json?.message ?? ""), "review without purchase blocked", `status=${notBoughtPost.status} msg=${notBoughtPost.json?.message}`);

    const notBoughtVideo = new FormData();
    notBoughtVideo.append("video", new Blob([Buffer.from("nope")], { type: "video/mp4" }), "nope.mp4");
    const nv = await fetch(BASE + "/api/products/banana-family/reviews/video", {
      method: "POST", headers: { Authorization: `Bearer ${kavyaToken}` }, body: notBoughtVideo,
    });
    ok(nv.status === 403, "video upload without purchase blocked", `status=${nv.status}`);

    const fd = new FormData();
    fd.append("video", new Blob([Buffer.from("vannu-review-video")], { type: "video/mp4" }), "review.mp4");
    const upRes = await fetch(BASE + "/api/products/banana-premium/reviews/video", {
      method: "POST", headers: { Authorization: `Bearer ${kavyaToken}` }, body: fd,
    });
    const up = await upRes.json();
    ok(upRes.status === 200 && /^\/uploads\/videos\/.+\.mp4$/.test(up?.url ?? ""), "buyer video upload", JSON.stringify(up));
    const servedVideo = await fetch(BASE + up.url);
    ok(servedVideo.status === 200, "uploaded review video served statically", `status=${servedVideo.status}`);

    const badFd = new FormData();
    badFd.append("video", new Blob([Buffer.from("x")], { type: "video/x-msvideo" }), "clip.avi");
    const badUp = await fetch(BASE + "/api/products/banana-premium/reviews/video", {
      method: "POST", headers: { Authorization: `Bearer ${kavyaToken}` }, body: badFd,
    });
    ok(badUp.status === 400, "non-video extension rejected", `status=${badUp.status}`);

    const created = await call("/api/products/banana-premium/reviews", {
      method: "POST", token: kavyaToken,
      body: { stars: 5, text: "Rich banana flavour — my kids finish the glass every morning.", videoUrl: up.url },
    });
    ok(created.status === 201 && created.json?.userName === "Kavya R." && created.json?.videoUrl === up.url, "buyer creates text+video review", JSON.stringify(created.json));

    const dup = await call("/api/products/banana-premium/reviews", {
      method: "POST", token: kavyaToken, body: { stars: 4, text: "Trying again" },
    });
    ok(dup.status === 409, "duplicate review blocked", `status=${dup.status}`);

    const mineAfter = await call("/api/products/banana-premium/reviews/mine", { token: kavyaToken });
    ok(mineAfter.json?.review?.stars === 5 && mineAfter.json?.review?.videoUrl === up.url, "my-review status returns the saved review", JSON.stringify(mineAfter.json));

    const publicList = await call("/api/products/banana-premium/reviews");
    const pub = publicList.json?.find?.((r) => r.id === created.json?.id);
    ok(publicList.status === 200 && pub?.userName === "Kavya R." && pub?.videoUrl === up.url, "public review list exposes name + video", JSON.stringify(publicList.json));

    const detailAfter = await call("/api/products/banana-premium");
    const detailReview = detailAfter.json?.reviews?.find?.((r) => r.id === created.json?.id);
    ok(Boolean(detailReview) && detailReview?.userName === "Kavya R." && detailReview?.videoUrl === up.url, "product detail reviews include name + video");

    const meeraStatus = await call("/api/products/banana-family/reviews/mine", { token: meeraToken });
    ok(meeraStatus.json?.purchased === true && meeraStatus.json?.review === null, "shipped order still counts as purchased", JSON.stringify(meeraStatus.json));
  }

  const cancel = await call(`/api/orders/${custOrder.json?.ref}/cancel`, { method: "POST", token: kavyaToken });
  ok(cancel.status === 200 && cancel.json?.status === "Cancelled", "customer cancels own processing order");
  ok((await stockBefore("banana-premium")) === premiumBefore, "cancel restocks inventory", `now=${await stockBefore("banana-premium")}`);

  const recancel = await call(`/api/orders/${custOrder.json?.ref}/cancel`, { method: "POST", token: kavyaToken });
  ok(recancel.status === 400, "double cancel rejected", `status=${recancel.status}`);

  /* order-specific ownership walls */
  ok((await call(`/api/orders/${meeraOrder.json?.ref}`, { token: kavyaToken })).status === 404, "other customers cannot read someone else's order");
  ok((await call(`/api/orders/${meeraOrder.json?.ref}`)).status === 401, "anonymous GET by ref blocked");
}

/* ---------- 6. ownership + role walls ---------- */
ok((await call("/api/orders")).status === 401, "anonymous cannot list orders");
ok((await call("/api/admin/orders", { token: kavyaToken })).status === 403, "customer cannot see admin orders");
ok((await fetch(BASE + "/api/admin/products/image", { method: "POST" })).status === 401, "anonymous image upload blocked");

/* ---------- 7. image upload (admin multipart) ---------- */
{
  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
  const fd = new FormData();
  fd.append("image", new Blob([PNG], { type: "image/png" }), "test-product.png");
  const res = await fetch(BASE + "/api/admin/products/image", { method: "POST", headers: { Authorization: `Bearer ${adminToken}` }, body: fd });
  const up = await res.json();
  ok(res.status === 200 && /^\/uploads\/.+\.png$/.test(up?.url ?? ""), "admin image upload", JSON.stringify(up));

  const served = await fetch(BASE + up.url);
  ok(served.status === 200, "uploaded image served statically", `status=${served.status}`);

  const upd = await call("/api/admin/products/banana-family", {
    method: "PUT", token: adminToken,
    body: {
      slug: "banana-family", name: "Banana Family Pack", meta: "1kg · Best value", tag: "Bestseller",
      category: "Fruit", price: 999.99, mrp: 1199.99, image: up.url,
      shortDesc: "Our 1kg family pack - the best value per gram. Perfect for daily smoothies, baking and the whole family.",
      description: "The Banana Family Pack is our largest size at 1kg, offering the best value per gram for households that use banana powder daily. Same stone-ground Elakki quality, packed in a resealable family-sized pouch.",
      ingredients: "100% ripe banana (Musa acuminata)\nNo added sugar\nNo preservatives or additives\nNo maltodextrin or anti-caking agents\nGluten-free & vegan",
      stock: 20, isActive: true,
    },
  });
  ok(upd.status === 200, "admin can update product with uploaded image", `status=${upd.status}`);
  const detail = await call("/api/products/banana-family");
  ok(detail.json?.image === up.url, "uploaded image flows to the storefront detail", `image=${detail.json?.image}`);

  /* restore bundled image + stock */
  await putProduct(20);

  const fd2 = new FormData();
  fd2.append("image", new Blob([PNG], { type: "text/html" }), "index.html");
  const res2 = await fetch(BASE + "/api/admin/products/image", { method: "POST", headers: { Authorization: `Bearer ${adminToken}` }, body: fd2 });
  ok(res2.status === 400, "non-image upload rejected", `status=${res2.status}`);
}

/* ---------- forgot / reset password (code is parsed from otp-dev.log) ---------- */
{
  /* request a reset code for the freshly registered account */
  const fp = await call("/api/auth/forgot-password", {
    method: "POST", encrypted: true,
    body: { email: regEmail },
  });
  ok(fp.status === 200 && fp.json?.sent === true, "forgot-password accepts the request", `status=${fp.status}`);

  /* unknown emails must not reveal whether the account exists */
  const fpUnknown = await call("/api/auth/forgot-password", {
    method: "POST", encrypted: true,
    body: { email: "nobody-here@test.in" },
  });
  ok(fpUnknown.status === 200 && fpUnknown.json?.sent === true, "forgot-password stays silent for unknown emails", `status=${fpUnknown.status}`);

  /* the reset code only exists in the dev mail log */
  const fs = await import("node:fs");
  const logText = fs.readFileSync("backend/Vannu.Api/otp-dev.log", "utf8");
  const codeMatch = [...logText.matchAll(/font-size:34px[^>]*>(\d{6})</g)].at(-1);
  ok(!!codeMatch, "reset code was written to otp-dev.log", codeMatch?.[1] ?? "no code found");

  /* a wrong code must be rejected */
  const wrongCode = String((Number(codeMatch[1]) + 1) % 1000000).padStart(6, "0");
  const wrong = await call("/api/auth/reset-password", {
    method: "POST", encrypted: true,
    body: { email: regEmail, code: wrongCode, newPassword: "Rama@456" },
  });
  ok(wrong.status === 400, "wrong reset code rejected", `status=${wrong.status}`);

  /* the correct code sets the new password (and consumes the code) */
  const reset = await call("/api/auth/reset-password", {
    method: "POST", encrypted: true,
    body: { email: regEmail, code: codeMatch[1], newPassword: "Rama@456" },
  });
  ok(reset.status === 200, "correct reset code updates the password", JSON.stringify(reset.json));

  const reused = await call("/api/auth/reset-password", {
    method: "POST", encrypted: true,
    body: { email: regEmail, code: codeMatch[1], newPassword: "Rama@789" },
  });
  ok(reused.status === 400, "consumed reset code cannot be reused", `status=${reused.status}`);

  const newLogin = await call("/api/auth/login", {
    method: "POST", encrypted: true,
    body: { email: regEmail, password: "Rama@456" },
  });
  ok(newLogin.status === 200 && !!newLogin.json?.token, "login works with the new password", `status=${newLogin.status}`);

  const oldLogin = await call("/api/auth/login", {
    method: "POST", encrypted: true,
    body: { email: regEmail, password: "Rama@123" },
  });
  ok(oldLogin.status === 401, "old password is rejected after reset", `status=${oldLogin.status}`);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
