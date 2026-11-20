/** Pure formatting for the pilot metrics table (tested in tests/ui-campaigns.test.ts). */
import { WORKSPACE_TZ } from "@/lib/client/vocabulary";
import { utcToZonedLocal } from "@/lib/util/time";

/** Share as a percentage; a zero denominator shows "—". */
export function pct(count: number, denominator: number): string {
  if (!denominator) return "—";
  const v = (count / denominator) * 100;
  return `${v >= 10 || v === 0 ? Math.round(v) : Math.round(v * 10) / 10}%`;
}

/**
 * A count with its denominator in words: "12 of 40 completed attempts (30%)". The label comes from the API
 * ("of completed attempts"); a zero denominator drops the rate instead of showing a dash.
 */
export function ratioText(r: { count: number; denominator: number; label: string }): string {
  const label = (r.label ?? "").trim();
  const what = label.startsWith("of ") ? label.slice(3) : label;
  const base = `${r.count} of ${r.denominator}${what ? ` ${what}` : ""}`;
  return r.denominator ? `${base} (${pct(r.count, r.denominator)})` : base;
}

/** Minutes as "35 min", "2 h 5 min", "3 d 4 h". */
export function fmtMinutes(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return "—";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  if (m < 60 * 24) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  const d = Math.floor(m / (60 * 24));
  const h = Math.floor((m % (60 * 24)) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}

export type MetricsRange = "all" | "today" | "7d" | "30d";

export const METRICS_RANGES: { id: MetricsRange; label: string }[] = [
  { id: "all", label: "All time" },
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
];

/**
 * Query string for GET /api/metrics. "Today" is the workspace's calendar day, sent as a date ("from=2026-11-19") so the
 * server resolves it to midnight in the same zone it uses for every other day boundary (not the browser's midnight).
 * The 7- and 30-day ranges are rolling windows ending now.
 */
export function metricsPath(range: MetricsRange, now: Date = new Date()): string {
  if (range === "all") return "/api/metrics";
  if (range === "today") return `/api/metrics?from=${utcToZonedLocal(now, WORKSPACE_TZ).slice(0, 10)}`;
  const from = new Date(now.getTime() - (range === "7d" ? 7 : 30) * 86400000);
  return `/api/metrics?from=${encodeURIComponent(from.toISOString())}`;
}
