/**
 * Pilot metrics from stored records only. Completed attempts = saved outcomes (imported call history excluded);
 * dial clicks are counted separately. Each ratio shows its count and denominator. A call that produced both a
 * referral and a callback counts once toward "opened a next step".
 */
import type { DB } from "../db";
import type { MetricsView, Ratio } from "../api-types";
import type { CallOutcome } from "../types";
import { CALL_OUTCOMES } from "../types";
import { badRequest } from "../http";
import { DEFAULT_TZ, zonedLocalToUtc } from "../util/time";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const IMPORTED = `idempotency_key LIKE 'import:%'`;

/** Range bounds: a date-only value means that whole day in the pilot's zone; `to` is inclusive. */
export function parseRange(from: string | null | undefined, to: string | null | undefined, timeZone = DEFAULT_TZ): { fromIso: string | null; toExclusiveIso: string | null } {
  const bound = (v: string, end: boolean): string => {
    const s = v.trim();
    if (DATE_ONLY.test(s)) {
      const start = zonedLocalToUtc(`${s}T00:00`, timeZone);
      if (Number.isNaN(start.getTime())) throw badRequest(`Invalid date "${s}"`);
      if (!end) return start.toISOString();
      const [y, m, d] = s.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
      return zonedLocalToUtc(`${next}T00:00`, timeZone).toISOString();
    }
    const t = new Date(s);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(s) || Number.isNaN(t.getTime())) throw badRequest(`Invalid date "${s}" (use YYYY-MM-DD or an ISO timestamp)`);
    return new Date(t.getTime() + (end ? 1 : 0)).toISOString();
  };
  const fromIso = from && from.trim() ? bound(from, false) : null;
  const toExclusiveIso = to && to.trim() ? bound(to, true) : null;
  if (fromIso && toExclusiveIso && fromIso >= toExclusiveIso) throw badRequest("The start of the range must be before its end");
  return { fromIso, toExclusiveIso };
}

function within(col: string, r: { fromIso: string | null; toExclusiveIso: string | null }): { sql: string; params: string[] } {
  const parts: string[] = [];
  const params: string[] = [];
  if (r.fromIso) {
    parts.push(`${col} >= ?`);
    params.push(r.fromIso);
  }
  if (r.toExclusiveIso) {
    parts.push(`${col} < ?`);
    params.push(r.toExclusiveIso);
  }
  return { sql: parts.length ? parts.join(" AND ") : "1=1", params };
}

export function computeMetrics(db: DB, opts: { from?: string | null; to?: string | null }): MetricsView {
  const range = parseRange(opts.from, opts.to);
  const w = within("occurred_at", range);
  const rows = db
    .prepare(
      `SELECT outcome, reached_person, has_referral, has_follow_up, opened_next_step FROM call_activities
       WHERE NOT (${IMPORTED}) AND ${w.sql}`,
    )
    .all(...w.params) as { outcome: CallOutcome; reached_person: number; has_referral: number; has_follow_up: number; opened_next_step: number }[];

  const total = rows.length;
  const ratio = (count: number): Ratio => ({ count, denominator: total, label: "of completed attempts" });
  const count = (pred: (r: (typeof rows)[number]) => boolean) => rows.filter(pred).length;

  const byOutcome = CALL_OUTCOMES.map((o) => ({ outcome: o.value, count: count((r) => r.outcome === o.value) }));

  const dw = within("created_at", range);
  const dials = (db.prepare(`SELECT COUNT(*) AS n FROM dial_events WHERE ${dw.sql}`).get(...dw.params) as { n: number }).n;

  return {
    from: opts.from?.trim() || null,
    to: opts.to?.trim() || null,
    completedAttempts: total,
    reachedPerson: ratio(count((r) => Number(r.reached_person) === 1)),
    openedNextStep: ratio(count((r) => Number(r.opened_next_step) === 1)),
    namedReferrals: ratio(count((r) => Number(r.has_referral) === 1)),
    agreedFollowUps: ratio(count((r) => Number(r.has_follow_up) === 1 && r.outcome !== "no_answer" && r.outcome !== "voicemail")),
    meetingsBooked: ratio(count((r) => r.outcome === "meeting_booked")),
    dialsOpened: Number(dials),
    researchToFirstDial: researchToFirstDial(db, range),
    byOutcome,
  };
}

/** Minutes from a facility's first research to its first dial (dialer opened, or a saved call if earlier/no click). */
function researchToFirstDial(db: DB, range: { fromIso: string | null; toExclusiveIso: string | null }): MetricsView["researchToFirstDial"] {
  const rows = db
    .prepare(
      `SELECT f.id, COALESCE(f.display_name, f.name) AS name, f.first_researched_at AS researched,
              (SELECT MIN(d.created_at) FROM dial_events d WHERE d.facility_id = f.id) AS first_dial,
              (SELECT MIN(a.occurred_at) FROM call_activities a WHERE a.facility_id = f.id AND NOT (a.${IMPORTED})) AS first_act
       FROM facilities f WHERE f.first_researched_at IS NOT NULL`,
    )
    .all() as { id: string; name: string; researched: string; first_dial: string | null; first_act: string | null }[];
  const samples: { facilityId: string; facilityName: string; minutes: number; at: string }[] = [];
  for (const r of rows) {
    const first = [r.first_dial, r.first_act].filter((x): x is string => !!x).sort()[0];
    if (!first) continue;
    if (range.fromIso && first < range.fromIso) continue;
    if (range.toExclusiveIso && first >= range.toExclusiveIso) continue;
    const minutes = (new Date(first).getTime() - new Date(r.researched).getTime()) / 60000;
    if (!Number.isFinite(minutes) || minutes < 0) continue;
    samples.push({ facilityId: r.id, facilityName: r.name, minutes: Math.round(minutes * 10) / 10, at: first });
  }
  samples.sort((a, b) => a.minutes - b.minutes || a.facilityName.localeCompare(b.facilityName) || a.facilityId.localeCompare(b.facilityId));
  return {
    facilitiesMeasured: samples.length,
    medianMinutes: median(samples.map((s) => s.minutes)),
    samples: samples.map(({ facilityId, facilityName, minutes }) => ({ facilityId, facilityName, minutes })),
  };
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const m = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return Math.round(m * 10) / 10;
}
