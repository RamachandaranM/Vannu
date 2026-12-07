/* AES-256-GCM payload envelope — wire-compatible with backend/Vannu.Api's
   PayloadCryptoMiddleware (same key, 12-byte nonce, ciphertext||16-byte tag).

   Wire shape (both directions):
     Content-Type: application/vnd.vannu.envelope+json
     { "v": 1, "iv": "<base64 12B>", "data": "<base64 ciphertext+tag>" }
   Envelope plaintext (inside "data", after decrypt):
     { "ts": <unix ms>, "body": <the real request/response JSON> }  // ts = replay guard (5 min)

   Configure the key once the app is real:
     .env → VITE_API_CRYPTO_KEY (same base64 32B key as API "Crypto:AesKey") */

const KEY_B64 = import.meta.env?.VITE_API_CRYPTO_KEY || "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";

const toBuf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const fromBuf = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

let keyPromise = null;
const getKey = () => {
  keyPromise ??= crypto.subtle.importKey("raw", toBuf(KEY_B64), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return keyPromise;
};

/** Wraps any request body into an encrypted envelope. */
export async function encryptPayload(body) {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ ts: Date.now(), body }));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  return { v: 1, iv: fromBuf(iv), data: fromBuf(data) };
}

/** Decrypts an API response envelope and returns its inner body. */
export async function decryptEnvelope(envelope) {
  const key = await getKey();
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toBuf(envelope.iv) },
    key,
    toBuf(envelope.data)
  );
  const parsed = JSON.parse(new TextDecoder().decode(raw));
  return parsed?.body ?? parsed;
}
