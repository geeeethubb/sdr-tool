/**
 * POST /api/auth/logout -> { ok: true } and clears the `sdr_session` cookie. Works whether or not a session is valid
 * (signing out must never fail); handle() still applies the host and cross-site checks, so another site cannot sign
 * the rep out.
 */
import { NextResponse } from "next/server";
import { handle } from "@/lib/http";
import { onVercel } from "@/lib/auth/env";
import { clearedSessionCookie, wantsSecureCookie } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req) => {
  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(clearedSessionCookie(wantsSecureCookie(req, onVercel())));
  return res;
});
