/** Pure copy helpers for campaign actions (tested in tests/ui-campaigns.test.ts). */
import type { AddMembersResponse, CampaignSummary, FacilityCard } from "@/lib/api-types";
import { dateWithAge } from "@/components/calls/queue";

/** The Members view's way back to Research (the operating guide names this label). */
export const ADD_FROM_RESEARCH = "Add from Research";

/** Last-activity cell: "Nov 18 · today", or just "Oct 1" once the age would only repeat the date. */
export function lastActivityLabel(iso: string, now: Date = new Date()): string {
  const { date, age } = dateWithAge(iso, now);
  return age ? `${date} · ${age}` : date;
}

/**
 * "Added 3 to East Bay snacks · 1 already in campaign" / "Already in East Bay snacks" / "All 4 already in …".
 * "None added to …" when nothing was added or already present (everything selected was held for review).
 */
export function addedMessage(r: Pick<AddMembersResponse, "added" | "alreadyPresent"> & { campaign: { name: string } }): string {
  const name = r.campaign.name;
  if (r.added > 0) return `Added ${r.added} to ${name}${r.alreadyPresent ? ` · ${r.alreadyPresent} already in campaign` : ""}`;
  if (r.alreadyPresent > 1) return `All ${r.alreadyPresent} already in ${name}`;
  if (r.alreadyPresent === 1) return `Already in ${name}`;
  return `None added to ${name}`;
}

/**
 * The full one-line result after Add to campaign: the actual added / already-present / held counts, e.g.
 * "Added 3 to East Bay snacks · 1 already in campaign · 1 held for review". The held clause appears only when the
 * server held facilities back, so the existing confirmation strings are unchanged otherwise.
 */
export function addResultLine(r: Pick<AddMembersResponse, "added" | "alreadyPresent" | "held"> & { campaign: { name: string } }): string {
  const held = r.held?.length ?? 0;
  return `${addedMessage(r)}${held ? ` · ${held} held for review` : ""}`;
}

/** Held-for-review facilities in words: "Best 30 Wholesale Bakeries — Directory page, not a named site". */
export function heldLines(held: AddMembersResponse["held"]): string[] {
  return (held ?? []).map((h) => (h.reason ? `${h.name} — ${h.reason}` : h.name));
}

/**
 * Linked duplicates in words. Selecting two records of the same site adds the site once, under its canonical record:
 * "1 selected record is the same site as Harbor Provisions — Emeryville site, so it was counted once."
 */
export function mappedMessage(r: Pick<AddMembersResponse, "mapped"> & { campaign: { members?: { facility: { id: string; name: string } }[] } }): string | null {
  const mapped = r.mapped ?? [];
  if (!mapped.length) return null;
  const nameOf = (id: string) => r.campaign.members?.find((m) => m.facility.id === id)?.facility.name ?? null;
  const targets = [...new Set(mapped.map((m) => m.toFacilityId))];
  const names = targets.map(nameOf).filter((n): n is string => !!n);
  const n = mapped.length;
  const subject = n === 1 ? "1 selected record is" : `${n} selected records are`;
  if (names.length === targets.length && names.length <= 2) {
    return `${subject} the same site as ${names.join(" and ")}, so ${n === 1 ? "it was" : "they were"} counted once.`;
  }
  return `${subject} the same site as another record, so ${n === 1 ? "it was" : "they were"} counted once.`;
}

/** Active campaigns, most recently used first (last activity, then last update). */
export function sortCampaigns(list: CampaignSummary[]): CampaignSummary[] {
  return list
    .filter((c) => c.status === "active")
    .slice()
    .sort((a, b) => (b.lastActivityAt ?? b.updatedAt).localeCompare(a.lastActivityAt ?? a.updatedAt) || a.name.localeCompare(b.name));
}

/** Campaign names are trimmed and collapsed; empty names are rejected. */
export function cleanCampaignName(raw: string): string | null {
  const v = raw.replace(/\s+/g, " ").trim();
  return v ? v.slice(0, 120) : null;
}

/**
 * Call readiness of a campaign member in words (spec §3): a site held for review or linked to another record is never
 * shown as callable — FacilityCard.callable only says a route exists — so it reads "held" / "linked" (its review line
 * says why) instead of a number. Otherwise: do not contact, a callable number, or needs a number.
 */
export function memberReadiness(f: Pick<FacilityCard, "dnc" | "callable" | "bestPhone" | "reviewStatus">): "dnc" | "held" | "linked" | "callable" | "needs_number" {
  if (f.dnc) return "dnc";
  if (f.reviewStatus === "needs_review") return "held";
  if (f.reviewStatus === "linked") return "linked";
  return f.callable && f.bestPhone ? "callable" : "needs_number";
}
