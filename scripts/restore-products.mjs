/* Dev-only helper: re-activate admin-hidden products.
   Usage: node scripts/restore-products.mjs [slug ...]   (defaults: banana, sugarcane) */
import { readFileSync } from "node:fs";
import crypto from "node:crypto";

const BASE = "http://localhost:5201";
const ENVELOPE = "application/vnd.vannu.envelope+json";
const parseJsonc = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,\s*([}\]])/g, "$1"));
const KEY = Buffer.from(parseJsonc(readFileSync("backend/Vannu.Api/appsettings.json", "utf8"))["Crypto"].AesKey, "base64");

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
  const d = crypto.createDecipheriv("aes-256-gcm", KEY, Buffer.from(iv, "base64"));
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString("utf8")).body;
};

const call = async (path, { method = "GET", body, token, encrypted = false } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    if (encrypted) {
      headers["Content-Type"] = ENVELOPE;
      payload = encryptJson(body);
    } else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const ct = res.headers.get("content-type") || "";
  const json = ct.includes(ENVELOPE) ? decryptEnvelope(await res.text()) : ct.includes("application/json") ? await res.json() : null;
  return { status: res.status, json };
};

const slugs = process.argv.length > 2 ? process.argv.slice(2) : ["banana", "sugarcane"];

const login = await call("/api/auth/login", {
  method: "POST", encrypted: true,
  body: { email: "admin@vannu.in", password: "Admin@123" },
});
const token = login.json.token;

const list = (await call("/api/admin/products", { token })).json;
for (const slug of slugs) {
  const p = list.find((x) => x.slug === slug);
  if (!p) { console.log(`SKIP ${slug} — not found`); continue; }
  if (p.isActive !== false) { console.log(`SKIP ${slug} — already active`); continue; }
  const res = await call(`/api/admin/products/${slug}`, { method: "PUT", token, body: { ...p, isActive: true } });
  console.log(`RESTORED ${slug} status=${res.status} isActive=${res.json?.isActive}`);
}
