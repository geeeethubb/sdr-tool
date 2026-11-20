"use client";
/**
 * The password form: one field, Enter submits, the button is disabled while a sign-in is in flight, and the server's
 * reason shows under the field (announced). On success the page is replaced by `next` (already sanitised by the
 * server, and sanitised again by POST /api/auth/login).
 */
import { useRef, useState } from "react";
import { LogIn } from "lucide-react";
import { api, ApiClientError } from "@/lib/client/api";
import s from "./auth.module.css";

export function LoginForm({ next }: { next: string }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Enter the password.");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ ok: true; next: string }>("/api/auth/login", { method: "POST", json: { password, next } });
      window.location.replace(res.next || next);
    } catch (err) {
      setError(err instanceof ApiClientError && err.status ? err.message : "Could not reach the workbench. Check the connection and try again.");
      setPassword("");
      setBusy(false);
      input.current?.focus();
    }
  }

  return (
    <form className={s.form} onSubmit={onSubmit} noValidate aria-busy={busy || undefined}>
      <div className="field">
        <label htmlFor="sdr-password">Password</label>
        <input
          ref={input}
          id="sdr-password"
          name="password"
          type="password"
          className="input"
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "login-error" : undefined}
        />
      </div>
      {error ? (
        <p id="login-error" role="alert" className={`error-text ${s.error}`}>
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
        <LogIn size={18} aria-hidden />
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
