/**
 * Match classification for stored results (docs/audit/analysis/U1-credibility.md §2.4). Builds two profiles of a
 * facility from its stored tags — STRONG (accepted evidence only) and WEAK (accepted + weak) — and runs the shared
 * matcher (src/lib/research/matching.ts) on both:
 *   strong match            → eligible (kind from the strong profile);
 *   only the weak one       → needs_review ("rests only on weak evidence"): weak evidence never decides a match;
 *   neither                 → unsupported (kept, hidden behind "Removed by validation").
 * The facility's own review status (identity / duplicates, written by the identity pass) then applies: a linked
 * facility's result is linked; a facility under review holds its result for review. Rep decisions win.
 */
import type { DB } from "../db";
import type { EvidenceAcceptance, MatchKind, ResultReviewStatus, ReviewReason } from "../types";
import type { FacilityRow } from "../read";
import { evaluateProfile, matchKindFor, storedProfile, type MatchEvaluation, type PreparedCriteria, type ProfileTag, type SiteProfile } from "../research/matching";
import { TAXONOMY_FAMILIES, familiesOf } from "../research/taxonomy";
import { isVerified } from "../research/researchUtil";
import { EvidenceJudge, strengthOf } from "./evidence";

export interface StrengthProfiles {
  /** Every verified tag counts (the pre-review view, used to explain removals). */
  all: SiteProfile;
  /** Accepted evidence only. */
  strong: SiteProfile;
  /** Accepted + weak evidence. */
  weak: SiteProfile;
  /** Strength of each tag, keyed "kind|value". */
  strength: Map<string, EvidenceAcceptance>;
}

const key = (t: Pick<ProfileTag, "kind" | "value">) => `${t.kind}|${t.value}`;

function demote(p: SiteProfile, keep: (t: ProfileTag) => boolean, typeOk: boolean): SiteProfile {
  return {
    ...p,
    facilityTypeStatus: typeOk ? p.facilityTypeStatus : "hypothesis",
    tags: p.tags.map((t) => (isVerified(t.status) && !keep(t) ? { ...t, status: "hypothesis" } : t)),
  };
}

/** Strong / weak / all profiles of a stored facility. */
export function strengthProfiles(db: DB, judge: EvidenceJudge, f: FacilityRow, name: string): StrengthProfiles {
  const all = storedProfile(db, f, name);
  const strength = new Map<string, EvidenceAcceptance>();
  for (const t of all.tags) strength.set(key(t), strengthOf(judge, t.evidenceIds));
  const typeEv = db
    .prepare(`SELECT id FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND field = 'facility_type' AND value = ?`)
    .all(f.id, f.facility_type) as { id: string }[];
  const typeStrength = typeEv.length ? strengthOf(judge, typeEv.map((r) => r.id)) : "accepted";
  return {
    all,
    strength,
    strong: demote(all, (t) => strength.get(key(t)) === "accepted", typeStrength === "accepted"),
    weak: demote(all, (t) => strength.get(key(t)) !== "rejected", typeStrength !== "rejected"),
  };
}

export interface ResultClassification {
  status: ResultReviewStatus;
  /** Kind from the profile that matched (strong, else weak); null when unsupported. */
  kind: MatchKind | null;
  reasons: ReviewReason[];
  /** The evaluation the kind / reason / shared workflow come from (strong, else weak, else the strong miss). */
  ev: MatchEvaluation;
  profile: SiteProfile;
  /** True when only weak evidence supports the match. */
  weakOnly: boolean;
}

function overlapValues(ev: MatchEvaluation): ProfileTag[] {
  return [...ev.productOverlap, ...ev.stepOverlap];
}

/**
 * Classify one stored result against the (accepted-evidence) criteria. `dropped` lists criteria terms the
 * reference no longer supports; `pcAll` (optional) is the pre-review criteria, used only to explain removals.
 */
export function classifyStoredResult(args: {
  db: DB;
  judge: EvidenceJudge;
  facility: FacilityRow;
  name: string;
  pc: PreparedCriteria;
  pcAll?: PreparedCriteria | null;
  dropped?: string[];
  isCustomer: boolean;
}): ResultClassification {
  const { judge, pc } = args;
  const prof = strengthProfiles(args.db, judge, args.facility, args.name);
  const evStrong = evaluateProfile(prof.strong, pc);
  if (evStrong.matched) {
    return { status: "eligible", kind: matchKindFor(evStrong, args.isCustomer), reasons: [], ev: evStrong, profile: prof.strong, weakOnly: false };
  }
  const evWeak = evaluateProfile(prof.weak, pc);
  if (evWeak.matched) {
    const parts = overlapValues(evWeak)
      .filter((t) => prof.strength.get(key(t)) === "weak")
      .map((t) => {
        const why = t.evidenceIds.map((id) => judge.reasonOf(id)).find(Boolean);
        return `“${t.value}”${why ? ` — ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ""}`;
      });
    return {
      status: "needs_review",
      kind: matchKindFor(evWeak, args.isCustomer),
      reasons: [
        {
          code: "weak_evidence_only",
          text: `The match rests only on weak evidence${parts.length ? `: ${parts.join("; ")}` : ""}. Confirm it before calling.`,
        },
      ],
      ev: evWeak,
      profile: prof.weak,
      weakOnly: true,
    };
  }
  // Unsupported: explain what the earlier match relied on (every verified tag, the pre-review criteria, and no family
  // scoping — the old matcher's view).
  const pcAll = args.pcAll ?? pc;
  const evAll = evaluateProfile(prof.all, { ...pcAll, criteriaFamilies: new Set<string>(), service: false });
  const reasons: ReviewReason[] = [];
  const dropped = new Set((args.dropped ?? []).map((d) => d.toLowerCase()));
  const siteFamilies = familiesOf(prof.strong.tags.filter((t) => t.kind === "product" && isVerified(t.status)).map((t) => t.value)).filter((f) => f !== "cpg_fulfillment");
  for (const t of overlapValues(evAll)) {
    const s = prof.strength.get(key(t));
    if (s === "rejected" || s === "weak") {
      const why = t.evidenceIds.map((id) => judge.reasonOf(id)).find(Boolean);
      reasons.push({ code: s === "rejected" ? "rejected_evidence" : "weak_evidence_only", text: `“${t.value}” at this site rests on ${s} evidence${why ? ` (${why.toLowerCase()})` : ""}.` });
    } else if (dropped.has(t.value)) {
      reasons.push({ code: "criterion_dropped", text: `“${t.value}” is no longer a search criterion: the reference company's only support for it failed validation.` });
    } else if (pc.service && t.kind === "product") {
      reasons.push({ code: "service_needs_step", text: `“${t.value}” is a product-only overlap; this search is for a service and needs the same documented work step.` });
    } else if (t.kind !== "product" && siteFamilies.length && ![...pc.criteriaFamilies].some((f) => siteFamilies.includes(f))) {
      reasons.push({ code: "family_scope", text: `“${t.value}” is documented for a different product family (${siteFamilies.map((f) => (TAXONOMY_FAMILIES as Record<string, string>)[f]?.toLowerCase() ?? f.replace(/_/g, " ")).join(", ")}), so it is not comparable here.` });
    } else if (t.kind === "process") {
      reasons.push({ code: "process_only", text: `“${t.value}” is a process, not a shared work step or product family.` });
    }
  }
  if (!reasons.length) {
    reasons.push({ code: "no_basis", text: evStrong.note ?? "No accepted evidence at this site matches the search criteria." });
  }
  return { status: "unsupported", kind: null, reasons: dedupeReasons(reasons), ev: evStrong, profile: prof.strong, weakOnly: false };
}

export function dedupeReasons(rs: ReviewReason[]): ReviewReason[] {
  const seen = new Set<string>();
  return rs.filter((r) => {
    const k = `${r.code}|${r.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
