import { useEffect, useState } from "react";
import {
  authOptions,
  register,
  requestCode,
  resetPassword,
} from "../api/interviewApi.js";

export default function AuthForm({ onSubmit }) {
  const [mode, setMode] = useState("login");
  const [enabled, setEnabled] = useState(null);
  const [retry, setRetry] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const login = mode === "login";
  const reset = mode === "reset";
  const needsCode = !login && enabled === true;

  useEffect(() => {
    let active = true;
    authOptions()
      .then((data) => {
        if (active) setEnabled(data.emailVerification);
      })
      .catch(() => {
        if (active) setEnabled("failed");
      });
    return () => {
      active = false;
    };
  }, [retry]);

  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds((n) => Math.max(0, n - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  function switchMode(next) {
    setMode(next);
    setPassword("");
    setCode("");
    setSent(false);
    setSeconds(0);
    setNotice("");
    setError("");
  }

  async function run(sendOnly) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (login) {
        await onSubmit({ email, password });
      } else if (sendOnly) {
        const result = await requestCode({ email, purpose: mode });
        setNotice(result.message);
        setSent(true);
        setCode("");
        setSeconds(60);
      } else {
        const result = reset
          ? await resetPassword({ email, code, password })
          : await register({
              name: name.trim(),
              email,
              password,
              ...(needsCode ? { code } : {}),
            });
        switchMode("login");
        setNotice(result.message);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const title = login
    ? "Welcome back"
    : reset
      ? "Reset password"
      : "Create your account";
  const action = login
    ? "Sign in"
    : needsCode && !sent
      ? "Send email code"
      : reset
        ? "Update password"
        : needsCode
          ? "Verify and create account"
          : "Create account";

  return (
    <form
      className="card auth-card"
      onSubmit={(e) => {
        e.preventDefault();
        run(needsCode && !sent);
      }}
    >
      <div className="eyebrow">Your interview workspace</div>
      <h2>{title}</h2>
      {notice && (
        <p className="hint" role="status">
          {notice}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="field">
        <label htmlFor="auth-email">Email</label>
        <input
          id="auth-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          readOnly={sent || busy}
          required
        />
      </div>
      {sent && (
        <>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => switchMode(mode)}
          >
            Change email
          </button>
          <div className="field">
            <label htmlFor="auth-code">6-digit email code</label>
            <input
              id="auth-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
              required
            />
            <small>
              Use the latest code within 5 minutes. You have 5 attempts.
            </small>
          </div>
          <button
            type="button"
            className="link-button"
            disabled={busy || seconds > 0}
            onClick={() => run(true)}
          >
            {seconds ? "Resend in " + seconds + "s" : "Resend code"}
          </button>
        </>
      )}
      {mode === "register" && (!needsCode || sent) && (
        <div className="field">
          <label htmlFor="auth-name">Name</label>
          <input
            id="auth-name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            minLength={2}
            maxLength={100}
          />
        </div>
      )}
      {(!needsCode || sent) && (
        <div className="field">
          <label htmlFor="auth-password">
            {reset ? "New password" : "Password"}
          </label>
          <input
            id="auth-password"
            type="password"
            autoComplete={login ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            maxLength={128}
          />
          {!login && <small>Use at least 8 characters.</small>}
          {reset && (
            <p className="hint">
              Updating your password signs you out on all devices.
            </p>
          )}
        </div>
      )}
      <div className="actions-row">
        <button className="primary" disabled={busy}>
          {busy ? "Please wait..." : action}
        </button>
      </div>
      {login && enabled === true && (
        <button
          type="button"
          className="link-button auth-mode-toggle"
          disabled={busy}
          onClick={() => switchMode("reset")}
        >
          Forgot password?
        </button>
      )}
      {login && enabled === "failed" && (
        <button
          type="button"
          className="link-button auth-mode-toggle"
          onClick={() => {
            setEnabled(null);
            setRetry((n) => n + 1);
          }}
        >
          Retry loading account options
        </button>
      )}
      <button
        type="button"
        className="link-button auth-mode-toggle"
        disabled={busy || (login && typeof enabled !== "boolean")}
        onClick={() => switchMode(login ? "register" : "login")}
      >
        {login ? "New here? Create an account" : "Back to sign in"}
      </button>
    </form>
  );
}
