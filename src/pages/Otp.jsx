import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert01Icon, ArrowLeft01Icon, LoaderCircleIcon, Mail01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { Button } from "../components/common/controls";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { AuthApi } from "../services/api";
import Seo from "../components/common/Seo";
import logo from "../assets/logo.jpg";

const LEN = 6;
const RESEND_SECS = 60;   // server throttles to one code per minute

export default function Otp() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { applySession } = useAuth();
  const { notify } = useToast();

  const email = state?.email;
  const name = state?.name ?? "";
  const wantsPath = state?.next ?? "/";
  const delivered = state?.sent !== false;   // false = the registration email failed

  const [digits, setDigits] = useState(Array(LEN).fill(""));
  const [sent, setSent] = useState(delivered);
  const [secs, setSecs] = useState(delivered ? RESEND_SECS : 0);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [error, setError] = useState(
    delivered ? "" : state?.message || "We couldn't send the code — tap Resend below."
  );
  const inputs = useRef([]);

  useEffect(() => {
    if (secs <= 0) return;
    const t = setTimeout(() => setSecs((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secs]);

  useEffect(() => {
    if (email) inputs.current[0]?.focus();
  }, [email]);

  const fill = useCallback((code) => {
    if (!/^\d{1,6}$/.test(code)) return;
    const chars = code.split("").concat(Array(LEN).fill("")).slice(0, LEN);
    setDigits(chars);
    const next = Math.min(code.length, LEN - 1);
    inputs.current[next]?.focus();
  }, []);

  const verify = useCallback(async (code) => {
    if (!/^\d{6}$/.test(code) || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await AuthApi.verifyOtp(email, code);
      applySession(res);
      notify(`Welcome to Vannu${name ? `, ${name.split(" ")[0]}` : ""}! Your email is verified.`);
      navigate(wantsPath, { replace: true });
    } catch (err) {
      const msg = err.message || "Verification failed. Please try again.";
      setError(msg);
      notify(msg);   // pop-up error for a wrong/expired OTP
      // Wrong/expired code: start over with a clean keypad.
      setDigits(Array(LEN).fill(""));
      inputs.current[0]?.focus();
    } finally {
      setBusy(false);
    }
  }, [email, busy, applySession, notify, navigate, wantsPath, name]);

  const setDigit = (idx, raw) => {
    const val = raw.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[idx] = val;
    setDigits(next);
    if (!error) setError("");
    if (val) inputs.current[idx + 1]?.focus();
    // All six filled → verify straight away, single submit is enough.
    if (val && next.every((d) => d !== "")) verify(next.join(""));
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

  const resend = async () => {
    if (secs > 0 || resendBusy) return;
    setResendBusy(true);
    setError("");
    try {
      await AuthApi.resendOtp(email);
      setSent(true);
      setSecs(RESEND_SECS);
      setError("");
      setDigits(Array(LEN).fill(""));
      inputs.current[0]?.focus();
      notify(`New code sent to ${email}.`);
    } catch (err) {
      const msg = err.message || "Couldn't resend right now — try again in a minute.";
      setError(msg);
      notify(msg);
    } finally {
      setResendBusy(false);
    }
  };

  if (!email) return <Navigate to="/register" replace />;

  return (
    <div className="auth">
      <Seo title="Verify your email" noindex path="/verify-otp" />
      <div className="auth__card panel">
        <Link className="auth__brand brand" to="/">
          <img className="brand__logo" src={logo} alt="Vannu" /> Vannu
        </Link>

        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-soft-bg text-brand">
          <HugeiconsIcon icon={Mail01Icon} size={26} strokeWidth={1.8} aria-hidden="true" />
        </span>
        <h1 className="mt-3 text-center">Verify your email</h1>
        <p className="muted text-center">
          {sent ? (
            <>We sent a 6-digit code to <strong className="text-text">{email}</strong>.
              Enter it below to finish creating your account.</>
          ) : (
            <>We couldn't send a code to <strong className="text-text">{email}</strong> yet.
              Tap “Resend code” below to try again.</>
          )}
        </p>

        <div className="otp" onPaste={onPaste} role="group" aria-label="6 digit verification code">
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

        {error && (
          <p className="mb-1 flex items-center justify-center gap-1.5 text-center text-sm font-medium text-red-600" role="alert">
            <HugeiconsIcon icon={Alert01Icon} size={15} strokeWidth={2} aria-hidden="true" />
            {error}
          </p>
        )}

        <Button
          type="button"
          variant="dark"
          className="auth__submit"
          disabled={busy || digits.some((d) => !d)}
          onClick={() => verify(digits.join(""))}
        >
          {busy && <HugeiconsIcon icon={LoaderCircleIcon} size={16} strokeWidth={2} className="animate-spin" />}
          {busy ? "Verifying…" : "Verify & continue"}
        </Button>

        <button
          type="button"
          onClick={resend}
          disabled={secs > 0 || resendBusy}
          className="mx-auto mt-4 flex items-center gap-1.5 text-sm font-semibold text-text transition-colors hover:text-brand disabled:cursor-not-allowed disabled:opacity-60"
        >
          {resendBusy
            ? <HugeiconsIcon icon={LoaderCircleIcon} size={15} strokeWidth={2} className="animate-spin" />
            : <HugeiconsIcon icon={RefreshIcon} size={15} strokeWidth={2} aria-hidden="true" />}
          {secs > 0 ? `Resend code in 0:${String(secs).padStart(2, "0")}` : "Resend code"}
        </button>

        <div className="auth__switch">
          <Link className="link-green inline-flex items-center gap-1" to="/register">
            <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={2} aria-hidden="true" />
            Use a different email
          </Link>
        </div>
      </div>
    </div>
  );
}
