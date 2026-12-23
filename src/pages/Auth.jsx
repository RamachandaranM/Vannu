import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert01Icon, Cancel01Icon, EyeIcon, EyeOffIcon, LoaderCircleIcon, LockIcon, Mail01Icon, UserIcon } from "@hugeicons/core-free-icons";
import { Button } from "../components/common/controls";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { GOOGLE_CLIENT_ID, loadGoogleScript } from "../utils/googleAuth";
import Seo from "../components/common/Seo";
import logo from "../assets/logo.jpg";

export default function Auth({ mode = "login" }) {
  const isRegister = mode === "register";
  const { login, register, loginWithGoogle } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  /* Shopping actions bounce guests here with context — honor it after sign-in. */
  const location = useLocation();
  const wantsPath =
    location.state?.from ||
    new URLSearchParams(location.search).get("next") ||
    "/";

  useEffect(() => {
    if (location.state?.notice) notify(location.state.notice);
  }, []); // run once on mount

  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", email: "", password: "" });

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (isRegister) {
        const pending = await register(form.name.trim(), form.email.trim(), form.password);
        if (pending?.requiresVerification) {
          navigate("/verify-otp", {
            state: {
              email: pending.email || form.email.trim().toLowerCase(),
              name: form.name.trim(),
              next: wantsPath,
              sent: pending.sent !== false,
              message: pending.message,
            },
          });
          return;
        }
        notify("Account created - welcome to Vannu!");
      } else {
        await login(form.email.trim(), form.password);
      }
      navigate(wantsPath, { replace: Boolean(location.state?.from) });
    } catch (err) {
      /* Unverified account: send the user to the code screen instead of a dead end. */
      if (!isRegister && err.status === 403 && err.details?.requiresVerification) {
        navigate("/verify-otp", {
          state: {
            email: err.details.email || form.email.trim().toLowerCase(),
            next: wantsPath,
            sent: false,
            message: err.message,
          },
        });
        return;
      }
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  /* Close (top-right) returns to wherever the visitor came from so they can
     keep browsing without an account — login is only needed to order. */
  const close = () => navigate(wantsPath, { replace: true });

  const forgot = () => navigate("/forgot-password");

  /* Google Identity Services: the GIS ID token is verified server-side
     (endpoint /api/auth/google) before a session is issued. */
  const onGoogleCredential = async (resp) => {
    setGoogleBusy(true);
    try {
      await loginWithGoogle(resp.credential);
      navigate(wantsPath, { replace: Boolean(location.state?.from) });
    } catch (err) {
      notify(err.message || "Google sign-in failed. Try email instead.");
    } finally {
      setGoogleBusy(false);
    }
  };

  const google = async () => {
    if (!GOOGLE_CLIENT_ID || googleBusy) return;
    setGoogleBusy(true);
    try {
      await loadGoogleScript();
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (resp) => { setGoogleBusy(false); onGoogleCredential(resp); },
      });
      window.google.accounts.id.prompt();
    } catch {
      setGoogleBusy(false);
      notify("Google sign-in isn't available right now.");
    }
  };

  return (
    <div className="auth">
      <Seo title={isRegister ? "Create Account" : "Login"} noindex path={isRegister ? "/register" : "/login"} />
      <div className="auth__card panel">
        <button
          type="button"
          className="auth__close"
          onClick={close}
          aria-label="Close and continue browsing"
          title="Close and continue browsing"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={17} strokeWidth={2} aria-hidden="true" />
        </button>
        <Link className="auth__brand brand" to="/">
          <img className="brand__logo" src={logo} alt="Vannu" /> Vannu
        </Link>
        <h1>{isRegister ? "Create your account" : "Welcome back"}</h1>
        <p className="muted">
          {isRegister
            ? "Save your orders and delivery addresses in one place."
            : "Login to track orders, reorder and manage your address."}
        </p>

        {GOOGLE_CLIENT_ID && (
          <>
            <button type="button" className="auth__google" onClick={google} disabled={googleBusy}>
              <span className="auth__google-g" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="19" height="19">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                  <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                </svg>
              </span>
              {googleBusy ? "Connecting…" : "Continue with Google"}
            </button>
            <div className="auth__or"><span>{isRegister ? "or sign up with email" : "or continue with email"}</span></div>
          </>
        )}

        <form className="auth__form" onSubmit={submit}>
          {isRegister && (
            <label className="field field--icon">
              <span className="field__label">Full name</span>
              <div className="field__box">
                <input value={form.name} onChange={set("name")} required placeholder="Your full name" autoComplete="name" />
                <HugeiconsIcon icon={UserIcon} size={18} strokeWidth={1.8} className="field__glyph" aria-hidden="true" />
              </div>
            </label>
          )}

          <label className="field field--icon">
            <span className="field__label">Email</span>
            <div className="field__box">
              <input
                type="email"
                value={form.email}
                onChange={set("email")}
                required
                placeholder="you@example.com"
                autoComplete="email"
              />
              <HugeiconsIcon icon={Mail01Icon} size={18} strokeWidth={1.8} className="field__glyph" aria-hidden="true" />
            </div>
          </label>

          <div className="field field--icon">
            <span className="field__top">
              <label className="field__label" htmlFor="auth-password">Password</label>
            </span>
            <div className="field__box">
              <input
                id="auth-password"
                type={show ? "text" : "password"}
                value={form.password}
                onChange={set("password")}
                required
                minLength={8}
                placeholder="••••••••"
                autoComplete={isRegister ? "new-password" : "current-password"}
              />
              <HugeiconsIcon icon={LockIcon} size={18} strokeWidth={1.8} className="field__glyph" aria-hidden="true" />
              <button
                type="button"
                className="field__eye"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Hide password" : "Show password"}
                aria-pressed={show}
              >
                <HugeiconsIcon icon={show ? EyeOffIcon : EyeIcon} size={17} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              {isRegister ? (
                <span className="field__hint">At least 8 characters.</span>
              ) : (
                <span />
              )}
              {!isRegister && (
                <button type="button" className="field__helper link-green" onClick={forgot}>
                  Forgot password?
                </button>
              )}
            </div>
          </div>

          {error && (
            <p className="mb-1 flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2.5 text-sm font-medium text-red-600" role="alert">
              <HugeiconsIcon icon={Alert01Icon} size={15} strokeWidth={2} aria-hidden="true" />
              {error}
            </p>
          )}

          <Button type="submit" variant="dark" className="auth__submit" disabled={busy}>
            {busy && (
              <HugeiconsIcon icon={LoaderCircleIcon} size={16} strokeWidth={2} className="animate-spin" />
            )}
            {isRegister ? (busy ? "Sending code…" : "Create account") : (busy ? "Logging in…" : "Login")}
          </Button>
        </form>

        <div className="auth__switch">
          {isRegister ? (
            <>Already have an account? <Link className="link-green" to="/login">Login</Link></>
          ) : (
            <>New to Vannu? <Link className="link-green" to="/register">Create an account</Link></>
          )}
        </div>
      </div>
    </div>
  );
}
