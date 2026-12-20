import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert01Icon, ArrowLeft01Icon, LockIcon, LoaderCircleIcon, Mail01Icon,
  RefreshIcon, Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "../components/common/controls";
import { AuthApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import Seo from "../components/common/Seo";
import logo from "../assets/logo.jpg";

const LEN = 6;
const RESEND_SECS = 60;   // server throttles to one code per minute

/* Password reset in three steps: request a code → confirm it + set a new
   password → done. The emailed 6-digit code proves control of the inbox
   (same hashed-code service the dormant OTP flow uses). In development with
   SMTP unconfigured the code is written to backend/Vannu.Api/otp-dev.log. */
export default function ForgotPassword() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [step, setStep] = useState("email");   // email → reset → done
  const [email, setEmail] = useState(state?.email ?? "");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [secs, setSecs] = useState(0);

  const [digits, setDigits] = useState(Array(LEN).fill(""));
  const inputs = useRef([]);

  useEffect(() => {
    if (secs <= 0) return;
    const t = setTimeout(() => setSecs((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secs]);

  const code = digits.join("");
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  /* ---------- step 1: request the code (also the resend path) ---------- */
  const sendCode = async () => {
    if (busy || !emailOk) return;
    setBusy(true);
    setError("");
    try {
      await AuthApi.forgotPassword(email.trim());
      setStep("reset");
      setSecs(RESEND_SECS);
      setDigits(Array(LEN).fill(""));
      inputs.current[0]?.focus();
      notify(`Reset code sent to ${email.trim()}.`);
    } catch (err) {
      setError(err.message || "Couldn't send the code. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  /* ---------- keypad behaviour (paste, backspace, auto-advance) ---------- */
  const fill = useCallback((val) => {
    if (!/^\d{1,6}$/.test(val)) return;
    const chars = val.split("").concat(Array(LEN).fill("")).slice(0, LEN);
    setDigits(chars);
    inputs.current[Math.min(val.length, LEN - 1)]?.focus();
  }, []);

  const setDigit = (idx, raw) => {
    const val = raw.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[idx] = val;
    setDigits(next);
    if (val) inputs.current[idx + 1]?.focus();
  };

  const onKey = (idx, e) => {
    if (e.key === "Backspace" && !digits[idx] && idx > 0) {
      inputs.current[idx - 1]?.focus();
      setDigits((ds) => ds.map((d, i) => (i === idx - 1 ? "" : d)));
    }
  };

  const onPaste = (e) => {
    e.preventDefault();
    fill(e.clipboardData.getData("text").replace(/\D/g, ""));
  };

  /* ---------- step 2: confirm the code + set the new password ---------- */
  const reset = async () => {
    if (busy || code.length !== LEN || pw.length < 8) return;
    setBusy(true);
    setError("");
    try {
      await AuthApi.resetPassword(email.trim(), code, pw);
      setStep("done");
    } catch (err) {
      const msg = err.message || "Reset failed. Please try again.";
      setError(msg);
      setDigits(Array(LEN).fill(""));
      inputs.current[0]?.focus();
    } finally {
      setBusy(false);
    }
  };

  const toLogin = () =>
    navigate("/login", {
      replace: true,
      state: { notice: "Password updated — sign in with your new password." },
    });

  return (
    <div className="auth">
      <Seo title="Reset Password" noindex path="/forgot-password" />
      <div className="auth__card panel">
        <Link className="auth__brand brand" to="/">
          <img className="brand__logo" src={logo} alt="Vannu" /> Vannu
        </Link>

        {step === "email" && (
          <>
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-soft-bg text-brand">
              <HugeiconsIcon icon={LockIcon} size={26} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <h1 className="mt-3 text-center">Forgot password?</h1>
            <p className="muted text-center">
              Enter the email on your Vannu account and we'll send a 6-digit reset code.
            </p>

            <label className="field field--icon">
              <span className="field__label">Email</span>
              <div className="field__box">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  autoComplete="email"
                  onKeyDown={(e) => e.key === "Enter" && sendCode()}
                />
                <HugeiconsIcon icon={Mail01Icon} size={18} strokeWidth={1.8} className="field__glyph" aria-hidden="true" />
              </div>
            </label>

            {error && (
              <p className="mb-1 flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2.5 text-sm font-medium text-red-600" role="alert">
                <HugeiconsIcon icon={Alert01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                {error}
              </p>
            )}

            <Button type="button" variant="dark" className="auth__submit"
              disabled={busy || !emailOk} onClick={sendCode}>
              {busy && <HugeiconsIcon icon={LoaderCircleIcon} size={16} strokeWidth={2} className="animate-spin" />}
              {busy ? "Sending code…" : "Send reset code"}
            </Button>

            <div className="auth__switch">
              <Link className="link-green inline-flex items-center gap-1" to="/login">
                <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={2} aria-hidden="true" />
                Back to login
              </Link>
            </div>
          </>
        )}

        {step === "reset" && (
          <>
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-soft-bg text-brand">
              <HugeiconsIcon icon={Mail01Icon} size={26} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <h1 className="mt-3 text-center">Check your email</h1>
            <p className="muted text-center">
              We sent a 6-digit code to <strong className="text-text">{email.trim()}</strong>.
              Enter it below with a new password.
            </p>

            <div className="otp" onPaste={onPaste} role="group" aria-label="6 digit reset code">
              {digits.map((d, i) => (
                <input
                  key={i}
                  ref={(el) => { inputs.current[i] = el; }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={i === 0 ? "one-time-code" : "off"}
                  maxLength={1}
                  value={d}
                  disabled={busy}
                  aria-label={`Digit ${i + 1}`}
                  onChange={(e) => setDigit(i, e.target.value)}
                  onKeyDown={(e) => onKey(i, e)}
                  onFocus={(e) => e.target.select()}
                />
              ))}
            </div>

            <label className="field field--icon">
              <span className="field__label">New password</span>
              <div className="field__box">
                <input
                  type="password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  required
                  minLength={8}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  onKeyDown={(e) => e.key === "Enter" && reset()}
                />
                <HugeiconsIcon icon={LockIcon} size={18} strokeWidth={1.8} className="field__glyph" aria-hidden="true" />
              </div>
            </label>

            {error && (
              <p className="mb-1 flex items-center gap-1.5 text-center text-sm font-medium text-red-600" role="alert">
                <HugeiconsIcon icon={Alert01Icon} size={15} strokeWidth={2} aria-hidden="true" />
                {error}
              </p>
            )}

            <Button type="button" variant="dark" className="auth__submit"
              disabled={busy || code.length !== LEN || pw.length < 8} onClick={reset}>
              {busy && <HugeiconsIcon icon={LoaderCircleIcon} size={16} strokeWidth={2} className="animate-spin" />}
              {busy ? "Updating…" : "Reset password"}
            </Button>

            <button
              type="button"
              onClick={sendCode}
              disabled={secs > 0 || busy}
              className="mx-auto mt-4 flex items-center gap-1.5 text-sm font-semibold text-text transition-colors hover:text-brand disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy
                ? <HugeiconsIcon icon={LoaderCircleIcon} size={15} strokeWidth={2} className="animate-spin" />
                : <HugeiconsIcon icon={RefreshIcon} size={15} strokeWidth={2} aria-hidden="true" />}
              {secs > 0 ? `Resend code in 0:${String(secs).padStart(2, "0")}` : "Resend code"}
            </button>

            <div className="auth__switch">
              <Link className="link-green inline-flex items-center gap-1" to="/login">
                <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={2} aria-hidden="true" />
                Back to login
              </Link>
            </div>
          </>
        )}

        {step === "done" && (
          <>
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-soft-bg text-brand">
              <HugeiconsIcon icon={Tick02Icon} size={26} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <h1 className="mt-3 text-center">Password updated</h1>
            <p className="muted text-center">
              Your password has been changed. Use the new one to sign in.
            </p>

            <Button type="button" variant="dark" className="auth__submit" onClick={toLogin}>
              Login now
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
