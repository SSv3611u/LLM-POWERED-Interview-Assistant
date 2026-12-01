import { useState } from "react";

export default function AuthForm({ onSubmit, loading, notice }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  async function submit(event) { event.preventDefault(); const result = await onSubmit(mode, { name, email, password }); if (result === "registered") setMode("login"); }
  return <form className="card auth-card" onSubmit={submit}>
    <div className="eyebrow">Your interview workspace</div>
    <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
    {notice && <div className="hint" role="status">{notice}</div>}
    {mode === "register" && <div className="field"><label htmlFor="auth-name">Name</label><input id="auth-name" type="text" autoComplete="name" value={name} onChange={e => setName(e.target.value)} required minLength="2" /></div>}
    <div className="field"><label htmlFor="auth-email">Email</label><input id="auth-email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></div>
    <div className="field"><label htmlFor="auth-password">Password</label><input id="auth-password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={e => setPassword(e.target.value)} required minLength="8" /></div>
    <div className="actions-row"><button className="primary" disabled={loading}>{loading ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}</button></div>
    <button type="button" className="link-button auth-mode-toggle" onClick={() => setMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}</button>
  </form>
}
