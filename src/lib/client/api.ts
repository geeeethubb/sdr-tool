"use client";
/** Browser-side JSON client for /api routes. Errors surface the server's human-readable message. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, ReviewDecisionRequest, ReviewDecisionResponse } from "@/lib/api-types";

export class ApiClientError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(path, {
    ...rest,
    headers: { Accept: "application/json", ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: "no-store",
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const e = (data ?? {}) as ApiError;
    if (res.status === 401 && e.code === "unauthorized") redirectToLogin();
    throw new ApiClientError(e.error || `Request failed (${res.status})`, res.status, e.code, e.details);
  }
  return data as T;
}

/**
 * The session is missing or expired (sign-in is on): open /login, coming back to the current page afterwards. The
 * login page sanitises `next` again; this only ever sends the current same-site path and query.
 */
export function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  const { pathname, search } = window.location;
  if (pathname === "/login" || pathname.startsWith("/login/")) return;
  window.location.assign(`/login?next=${encodeURIComponent(pathname + search)}`);
}

/** Load JSON with optional polling. `reload()` refetches; `mutate()` replaces local data (e.g. after a save). */
export function useApi<T>(path: string | null, opts?: { refreshMs?: number }) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const pathRef = useRef(path);
  pathRef.current = path;

  const reload = useCallback(async () => {
    const p = pathRef.current;
    if (!p) return;
    try {
      const d = await api<T>(p);
      if (pathRef.current === p) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (pathRef.current === p) setError(e instanceof ApiClientError ? e : new ApiClientError(String(e), 0));
    } finally {
      if (pathRef.current === p) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!path) return;
    setLoading(true);
    void reload();
    if (!opts?.refreshMs) return;
    const t = setInterval(() => void reload(), opts.refreshMs);
    return () => clearInterval(t);
  }, [path, opts?.refreshMs, reload]);

  return { data, error, loading, reload, mutate: setData };
}

export function newIdempotencyKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/**
 * POST /api/review-decisions: a rep decision (confirm, reject, rename, link/unlink) that always wins over the
 * automatic credibility rules. Same JSON pattern as every other mutating call: same-origin fetch with a JSON body
 * (the server rejects cross-site and non-JSON writes).
 */
export function postReviewDecision(req: ReviewDecisionRequest): Promise<ReviewDecisionResponse> {
  return api<ReviewDecisionResponse>("/api/review-decisions", { method: "POST", json: req });
}
