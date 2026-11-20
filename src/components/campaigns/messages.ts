/** Pure copy helpers for campaign actions (tested in tests/ui-campaigns.test.ts). */
import type { AddMembersResponse, AddPlan, AddPlanNote, CampaignSummary, FacilityCard } from "@/lib/api-types";
import { CAMPAIGN_NAME_MAX } from "@/lib/types";
import { ADD_PLAN_NOTE_LABEL, plural } from "@/lib/client/vocabulary";
import { dateWithAge } from "@/components/calls/queue";

/** The Members view's way back to Research (the operating guide names this label). */
export const ADD_FROM_RESEARCH = "Add from Research";

/** Last-activity cell: "Nov 18 · today", or just "Oct 1" once the age would only repeat the date. */
export function lastActivityLabel(iso: string, now: Date = new Date()): string {
  const { date, age } = dateWithAge(iso, now);
  return age ? `${date} · ${age}` : date;
}

/**
 * "Added 3 to Harbor snacks · 1 already in campaign" / "Already in Harbor snacks" / "All 4 already in …".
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
 * "Added 3 to Harbor snacks · 1 already in campaign · 1 held for review". The held clause appears only when the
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

/** Campaign names are trimmed and collapsed, and cut to CAMPAIGN_NAME_MAX (the server's limit); empty names are rejected. */
export function cleanCampaignName(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, CAMPAIGN_NAME_MAX).trim();
  return v ? v : null;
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

/* ------------------------------------------------------------------ */
/* Campaign picker (UC3): the server's plan in words                    */
/* ------------------------------------------------------------------ */

/** Order the noted groups read in: what cannot be called first, then where the site is. */
const NOTE_ORDER: AddPlanNote[] = ["held_in_search", "do_not_contact", "customer", "needs_number", "reference_site", "outside_territory", "territory_unverified"];

/**
 * One line per noted group of the facilities that will be added (decision 3: reported, never a new block), e.g.
 * "Reference site — outside the territory" for one facility, "2 facilities: Needs a number — not callable yet" for
 * several. A reference site is not also reported as outside the territory.
 */
export function planNoteLines(plan: Pick<AddPlan, "noted">, total: number): string[] {
  const noted = plan.noted ?? {};
  const out: string[] = [];
  for (const k of NOTE_ORDER) {
    const n = noted[k] ?? 0;
    if (n <= 0) continue;
    if (k === "outside_territory" && (noted.reference_site ?? 0) >= n) continue;
    out.push(total <= 1 ? ADD_PLAN_NOTE_LABEL[k] : `${plural(n, "facility", "facilities")}: ${ADD_PLAN_NOTE_LABEL[k]}`);
  }
  return out;
}

/**
 * The canonical facility Open call queue lands on: the first requested facility that was added or already there
 * (plan order), else the first requested one not held (through any same-site mapping), else the first already-present
 * one; null when none.
 */
export function queueFocusId(r: {
  queueFacilityId?: string | null;
  plan?: Pick<AddPlan, "facilities"> | null;
  alreadyPresentFacilityIds?: readonly string[] | null;
  mapped?: readonly { fromFacilityId: string; toFacilityId: string }[] | null;
  requested?: readonly string[] | null;
  held?: readonly { facilityId: string }[] | null;
}): string | null {
  if (r.queueFacilityId) return r.queueFacilityId;
  const fromPlan = r.plan?.facilities.find((f) => f.outcome === "add" || f.outcome === "already_member");
  if (fromPlan) return fromPlan.canonicalId;
  const held = new Set((r.held ?? []).map((h) => h.facilityId));
  const first = (r.requested ?? []).find((id) => !held.has(id));
  if (first) return r.mapped?.find((m) => m.fromFacilityId === first)?.toFacilityId ?? first;
  return r.alreadyPresentFacilityIds?.[0] ?? null;
}

/** "/campaigns/<id>?f=<facility>" — that facility's entry in the campaign's call queue; the queue itself without one. */
export function queueHref(campaignId: string, facilityId: string | null | undefined): string {
  const base = `/campaigns/${encodeURIComponent(campaignId)}`;
  return facilityId ? `${base}?f=${encodeURIComponent(facilityId)}` : base;
}
