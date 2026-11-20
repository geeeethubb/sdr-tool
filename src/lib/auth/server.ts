/** Session helpers for server components (the login page). Server only. */
import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionKey, verifySession } from "./session";

/** True when this request carries a valid session cookie for the current password. */
export async function signedIn(): Promise<boolean> {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value, sessionKey());
}
