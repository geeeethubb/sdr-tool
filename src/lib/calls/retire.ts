/**
 * Contact–number corrections.
 * - Wrong person: retire only the pairing of one contact with one phone; other contacts keep the same switchboard.
 * - Confirmed disconnected: the number is marked disconnected and every route on it is retired, for every
 *   facility, contact and campaign. A number is E.164 + extension: a dead extension leaves the main line alone, while a
 *   dead main line takes its extensions with it (the whole trunk is out).
 * - Restore: an explicit user action; restoring a disconnected number brings back the routes it retired.
 */
import type { DB } from "../db";
import { upsertRoute } from "../repo";
import { nowIso } from "../util/ids";
import { isoDate } from "../util/time";

/**
 * Retire the pairing of `contactId` with `phoneId`. When the contact was only reached through a facility-level
 * route (no pairing row yet), a retired pairing is recorded so the queue never asks for that person on that
 * number again. Returns the number of routes retired.
 */
export function retirePairing(db: DB, contactId: string, phoneId: string, now: Date, activityId: string | null = null): number {
  const ts = nowIso(now);
  const existing = db.prepare(`SELECT COUNT(*) AS n FROM contact_routes WHERE contact_id = ? AND phone_id = ?`).get(contactId, phoneId) as { n: number };
  if (Number(existing.n) === 0) {
    const c = db.prepare(`SELECT facility_id FROM contacts WHERE id = ?`).get(contactId) as { facility_id: string | null } | undefined;
    const p = db.prepare(`SELECT kind FROM phone_numbers WHERE id = ?`).get(phoneId) as { kind: string } | undefined;
    if (c?.facility_id && p) {
      upsertRoute(db, {
        facilityId: c.facility_id,
        contactId,
        phoneId,
        routeType: p.kind === "direct" || p.kind === "mobile" ? "direct_line" : "referral",
        label: "Wrong person on this number",
        provenance: "call",
        sourceDate: isoDate(now), // the calendar day in the workspace zone
      });
    }
  }
  return db
    .prepare(
      `UPDATE contact_routes SET status = 'retired', retired_reason = 'wrong_person', retired_at = ?, retired_activity_id = ?, updated_at = ?
       WHERE contact_id = ? AND phone_id = ? AND status = 'active'`,
    )
    .run(ts, activityId, ts, contactId, phoneId).changes;
}

/**
 * Mark a number disconnected and retire every route on it. Returns the number of routes retired.
 *
 * A number is E.164 + extension. A disconnected extension ("main x214") retires only that extension: the main line
 * keeps working for everyone else. A disconnected main line (no extension) means the whole trunk is dead, so every
 * extension on it is marked disconnected too, stamped with the main line's disconnection so restoring the main line
 * brings them back (an extension that was disconnected on its own before stays disconnected).
 */
export function retireNumber(db: DB, phoneId: string, now: Date, activityId: string | null = null): number {
  const ts = nowIso(now);
  db.prepare(
    `UPDATE phone_numbers SET status = 'disconnected', disconnected_at = COALESCE(disconnected_at, ?),
       disconnected_activity_id = COALESCE(disconnected_activity_id, ?), updated_at = ?
     WHERE id = ?`,
  ).run(ts, activityId, ts, phoneId);
  const ids = [phoneId];
  const line = mainLine(db, phoneId);
  if (line) {
    const exts = db.prepare(`SELECT id FROM phone_numbers WHERE e164 = ? AND extension <> '' AND status = 'active'`).all(line.e164) as { id: string }[];
    for (const x of exts) {
      db.prepare(
        `UPDATE phone_numbers SET status = 'disconnected', disconnected_at = ?, disconnected_activity_id = ?, updated_at = ? WHERE id = ?`,
      ).run(line.disconnected_at, line.disconnected_activity_id, ts, x.id);
      ids.push(x.id);
    }
  }
  let retired = 0;
  for (const id of ids) {
    retired += db
      .prepare(
        `UPDATE contact_routes SET status = 'retired', retired_reason = 'disconnected', retired_at = ?, retired_activity_id = ?, updated_at = ?
         WHERE phone_id = ? AND status = 'active'`,
      )
      .run(ts, activityId, ts, id).changes;
  }
  return retired;
}

/** The phone row when it is a main line (no extension), with its disconnection stamp; null for an extension. */
function mainLine(
  db: DB,
  phoneId: string,
): { e164: string; status: string; disconnected_at: string | null; disconnected_activity_id: string | null } | null {
  const p = db.prepare(`SELECT e164, extension, status, disconnected_at, disconnected_activity_id FROM phone_numbers WHERE id = ?`).get(phoneId) as
    | { e164: string; extension: string; status: string; disconnected_at: string | null; disconnected_activity_id: string | null }
    | undefined;
  return p && !p.extension ? p : null;
}

/** Retire a single route for a manual reason (the rep's correction). */
export function retireRoute(db: DB, routeId: string, reason: "wrong_person" | "manual", now: Date): void {
  const ts = nowIso(now);
  db.prepare(
    `UPDATE contact_routes SET status = 'retired', retired_reason = ?, retired_at = ?, retired_activity_id = NULL, updated_at = ?
     WHERE id = ? AND status = 'active'`,
  ).run(reason, ts, ts, routeId);
}

/**
 * Bring a number back into service and restore the routes that were retired because it was disconnected. Restoring
 * a main line also restores the extensions that were disconnected along with it (same disconnection stamp).
 */
export function restoreNumber(db: DB, phoneId: string, now: Date): void {
  const ts = nowIso(now);
  const ids = [phoneId];
  const line = mainLine(db, phoneId);
  if (line && line.status === "disconnected") {
    const exts = db
      .prepare(
        `SELECT id FROM phone_numbers WHERE e164 = ? AND extension <> '' AND status = 'disconnected'
           AND disconnected_at IS ? AND disconnected_activity_id IS ?`,
      )
      .all(line.e164, line.disconnected_at, line.disconnected_activity_id) as { id: string }[];
    ids.push(...exts.map((x) => x.id));
  }
  for (const id of ids) {
    db.prepare(
      `UPDATE phone_numbers SET status = 'active', disconnected_at = NULL, disconnected_activity_id = NULL, updated_at = ? WHERE id = ?`,
    ).run(ts, id);
    db.prepare(
      `UPDATE contact_routes SET status = 'active', retired_reason = NULL, retired_at = NULL, retired_activity_id = NULL, updated_at = ?
       WHERE phone_id = ? AND status = 'retired' AND retired_reason = 'disconnected'`,
    ).run(ts, id);
  }
}

/** Explicitly restore one route (and its number, if the number had been marked disconnected). */
export function restoreRoute(db: DB, routeId: string, now: Date): void {
  const r = db.prepare(`SELECT phone_id FROM contact_routes WHERE id = ?`).get(routeId) as { phone_id: string | null } | undefined;
  if (!r) return;
  if (r.phone_id) {
    const p = db.prepare(`SELECT status FROM phone_numbers WHERE id = ?`).get(r.phone_id) as { status: string } | undefined;
    if (p?.status === "disconnected") restoreNumber(db, r.phone_id, now);
  }
  const ts = nowIso(now);
  db.prepare(
    `UPDATE contact_routes SET status = 'active', retired_reason = NULL, retired_at = NULL, retired_activity_id = NULL, updated_at = ? WHERE id = ?`,
  ).run(ts, routeId);
}
