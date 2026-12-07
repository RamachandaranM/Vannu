/* Google Identity Services — script loaded on demand, like the Razorpay loader.
   The GIS ID token ("credential") is passed RAW to the API; the server verifies
   it against Google (Google.Apis.Auth) and issues our own JWT. Nothing here
   decodes or trusts the token client-side. */

/** Optional: real OAuth Client ID from Google Cloud Console.
    1. console.cloud.google.com → APIs & Services → Credentials
    2. Create OAuth Client ID (Web) with JS origin http://localhost:5173
    3. Set it here AND in the API's "Google:ClientId" — the button only
       renders when this is non-empty. */
export const GOOGLE_CLIENT_ID = "";

const GSI_SRC = "https://accounts.google.com/gsi/client";

let gsiPromise = null;

export const loadGoogleScript = () => {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gsiPromise) {
    gsiPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = GSI_SRC;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => {
        gsiPromise = null; // allow retry
        reject(new Error("Failed to load Google Identity Services"));
      };
      document.head.appendChild(s);
    });
  }
  return gsiPromise;
};
