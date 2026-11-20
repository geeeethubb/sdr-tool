/**
 * POST /api/auth/login { password, next? } -> { ok: true, next } and the signed `sdr_session` cookie (DESIGN.md §3).
 * Constant-time password check; a wrong password answers 401 `invalid_password` after a fixed delay. `next` comes
 * back sanitised to a same-site relative path. Not gated by the proxy or handle()'s session check (it is how a session
 * starts); handle() still applies the host and cross-site checks.
 */
import { z } from "zod";
import { NextResponse } from "next/server";
import { handle, HttpError, readJson } from "@/lib/http";
import { authMode, onVercel, sdrPassword, SETUP_REQUIRED_MESSAGE } from "@/lib/auth/env";
import { LOGIN_FAILURE_DELAY_MS, passwordMatches, sanitizeNext, sessionCookie, sessionKey, signSession, wantsSecureCookie } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  password: z.string().max(1024),
  next: z.string().max(4096).nullish(),
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const POST = handle(async (req) => {
  const mode = authMode();
  if (mode === "setup_required") throw new HttpError(503, SETUP_REQUIRED_MESSAGE, "setup_required");
  if (mode === "open") throw new HttpError(409, "Sign-in is off: no SDR_PASSWORD is set, so this workbench is open.", "sign_in_off");
  const body = await readJson(req, Body);
  if (!passwordMatches(body.password, sdrPassword())) {
    await pause(LOGIN_FAILURE_DELAY_MS);
    throw new HttpError(401, "That password is not right. Check it and try again.", "invalid_password");
  }
  const key = sessionKey();
  if (!key) throw new HttpError(503, SETUP_REQUIRED_MESSAGE, "setup_required");
  const next = sanitizeNext(body.next);
  const res = NextResponse.json({ ok: true, next }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(sessionCookie(signSession(key), wantsSecureCookie(req, onVercel())));
  return res;
});
