"use client";
/**
 * East Bay Matches rows. A collapsed row reads facility (name, place, territory) → why it fits (one specific
 * clause + match kind) → route and next step (route type, number, basis; ask for). Exact address, what happens
 * there with its source, the full reason, unconfirmed items, the opening question, provenance, other saved
 * searches and campaign membership sit behind "Details". Targets are independent: the checkbox label selects, the
 * facility name opens the record, Details expands — there is no whole-row click.
 *
 * Rows held for review have no checkbox and state their reason: an unresolved identity leads with that problem and the
 * question that resolves it ("Who operates the site at …?"), a possible duplicate with its duplicate reason; the
 * original match reason stays in Details. A held row never shows a plain match kind: none while the identity is
 * unresolved, "Proposed: Company peer, unconfirmed" otherwise. Rows that are do not contact or not inside the
 * territory read like eligible rows but have no checkbox. Rows removed by validation, or rejected by a rep, are
 * listed with their reason under the matching label, one per site (a same-site record is named on it).
 * No numeric score is ever shown.
 */
import Link from "next/link";
import { useId, useState } from "react";
import { ChevronDown, ChevronRight, CircleAlert, ListChecks, PhoneOff, ShieldBan } from "lucide-react";
import type { SearchResultView } from "@/lib/api-types";
import { FACILITY_TYPE_LABEL, type EvidenceScope } from "@/lib/types";
import { DNC_LABEL, MATCH_KIND_LABEL, NEEDS_NUMBER_LABEL, RESULT_REVIEW_LABEL, scopeLabel, territoryText } from "@/lib/client/vocabulary";
import { operatorIfDistinct, plural } from "@/lib/client/format";
import { Pill, ProvenanceBadge } from "@/components/ui";
import { briefHref, searchHref } from "./batchRows";
import { sourceCount } from "./briefContent";
import { ClaimLine, ClaimSource, GroupedEvidence, ScopeChip } from "./Evidence";
import { placeOf } from "./labels";
import { addressField, askForText, openingQuestionText, routeCell, shortReasonText, whatHappensField } from "./matchFields";
import { REJECTED_BY_REP_LABEL, heldKindText, heldReason, isRepRejected, rejectionReasonText, reviewReasonText, type ContactBlock, type HeldReason } from "./searchFilters";
import s from "./research.module.css";

/** Facility record link; `from` lets the record name the search the rep came from. */
export function facilityHref(facilityId: string, searchId?: string | null): string {
  const base = `/facilities/${encodeURIComponent(facilityId)}`;
  return searchId ? `${base}?from=${encodeURIComponent(`search:${searchId}`)}` : base;
}

/**
 * Saved research shows its original date: the newest retrieval date among the match's evidence (each claim's own
 * retrieval date when it has one, else its source's).
 */
export function resultDate(r: SearchResultView, fallback: string | null): string | null {
  let best: string | null = null;
  for (const e of r.evidence) {
    const d = e.retrievedAt || e.source?.retrievedAt || null;
    if (d && (!best || d > best)) best = d;
  }
  return best ?? fallback;
}

const YEAR_MS = 365 * 86400000;

export interface ScopeOf {
  scope: EvidenceScope;
  year: number | null;
}

/**
 * What the evidence behind "what happens there" supports, with the source year. Without a scope from the server,
 * a publication date older than a year reads as historical.
 */
export function claimScope(r: Pick<SearchResultView, "whatHappens">, now: Date = new Date()): ScopeOf | null {
  const w = r.whatHappens;
  if (!w) return null;
  const pub = w.source?.publishedAt ? new Date(w.source.publishedAt.length === 10 ? `${w.source.publishedAt}T12:00:00Z` : w.source.publishedAt) : null;
  const year = pub && !Number.isNaN(pub.getTime()) ? pub.getUTCFullYear() : null;
  if (w.scope) return { scope: w.scope, year };
  if (pub && year && now.getTime() - pub.getTime() > YEAR_MS) return { scope: "historical", year };
  return null;
}

/**
 * Scope label for the collapsed reason: only when the supporting evidence is not plainly about this site today
 * ("Company-wide", "Historical (2022)", "Unverified").
 */
export function reasonScope(r: Pick<SearchResultView, "whatHappens">, now: Date = new Date()): string | null {
  const sc = claimScope(r, now);
  return sc && sc.scope !== "site" ? scopeLabel(sc.scope, sc.year) : null;
}

function placeLine(r: SearchResultView): string {
  const f = r.facility;
  return [placeOf(f.city, f.state), territoryText(f.territoryStatus, f.territoryZone)].filter(Boolean).join(" · ");
}

/** Route and next step: route type + number + basis, "Needs a number" or "Do not contact", then who to ask for. */
function RouteBlock({ r, now }: { r: SearchResultView; now?: Date }) {
  const route = routeCell(r, now);
  const askFor = askForText(r);
  return (
    <>
      {route.kind === "dnc" ? (
        <Pill tone="bad" icon={ShieldBan}>
          {DNC_LABEL}
        </Pill>
      ) : route.kind === "needs_number" ? (
        <Pill tone="warn" icon={PhoneOff}>
          {NEEDS_NUMBER_LABEL}
        </Pill>
      ) : (
        <div className={s.routeMain}>
          {route.typeLabel ? <span className={s.routeType}>{route.typeLabel}</span> : null}
          {route.phone ? <span className={s.phone}>{route.phone}</span> : null}
        </div>
      )}
      {route.basis ? <div className={s.routeNote}>{route.basis}</div> : null}
      {route.kind === "needs_number" && route.typeLabel ? <div className={s.routeNote}>{route.typeLabel}</div> : null}
      {route.note ? <div className={s.routeNote}>{route.note}</div> : null}
      <div className={s.askFor} data-field="ask-for">
        <span className={s.askLabel}>Ask for:</span> {askFor ?? <span className="faint">?</span>}
      </div>
    </>
  );
}

/** Everything behind "Details": exact address, what happens, full reason, question, sources, memberships. */
function DetailsPanel({
  r,
  id,
  open,
  searchId,
  dateFallback,
  linked,
  onRemember,
  held,
  now,
}: {
  r: SearchResultView;
  id: string;
  open: boolean;
  searchId?: string | null;
  dateFallback: string | null;
  linked?: SearchResultView[];
  onRemember?: () => void;
  /** A held row: its other review reasons are listed, and the original match reason is labeled as not yet confirmed. */
  held?: HeldReason | null;
  now?: Date;
}) {
  const f = r.facility;
  const operator = operatorIfDistinct(f.name, f.operatorName);
  const address = addressField(r);
  const happens = whatHappensField(r);
  const asked = openingQuestionText(r);
  // An identity hold asks its identity question on the row line; no packing opener is offered until the site is known.
  const opening = held?.identity ? null : asked;
  const scope = claimScope(r, now);
  return (
    <div id={id} className={s.rowDetails} hidden={!open} data-field="details">
      {held?.more.length ? (
        <div className={`${s.detailBlock} ${s.detailWide}`} data-field="review-reasons">
          <p className={s.detailLabel}>Also held because</p>
          <ul className={s.reasonList}>
            {held.more.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className={s.detailBlock} data-field="site">
        <p className={s.detailLabel}>Site</p>
        {operator ? (
          <div className={s.detailValue}>
            <span className="sr-only">Operator: </span>
            {operator}
          </div>
        ) : null}
        <div className={s.detailValue} data-field="address">
          <span className="sr-only">Address: </span>
          {address ? <ClaimLine claim={address} now={now} /> : <span className="faint">Address ?</span>}
        </div>
        <div className={`${s.detailValue} faint`}>{FACILITY_TYPE_LABEL[f.facilityType]}</div>
      </div>

      <div className={s.detailBlock} data-field="what-happens">
        <p className={s.detailLabel}>What happens there</p>
        {happens ? <ClaimLine claim={happens} className={s.happens} scope={scope} now={now} /> : <div className={`${s.happens} faint`}>What happens there ?</div>}
      </div>

      <div className={s.detailBlock} data-field="reason">
        <p className={s.detailLabel}>{held ? "Original match reason" : "Why it matches"}</p>
        <p className={s.detailText}>
          {r.sharedWorkflow ? <span className={s.workflow}>{r.sharedWorkflow}</span> : null}
          {r.sharedWorkflow && r.matchReason ? " — " : null}
          {r.matchReason || (!r.sharedWorkflow ? <span className="faint">Match reason ?</span> : null)}
        </p>
        {r.unconfirmed.length ? (
          <div className={s.qChips} role="group" aria-label="Unconfirmed">
            {r.unconfirmed.map((u) => (
              <span key={u} className={s.qChip}>
                {/\?\s*$/.test(u) ? u : `${u} ?`}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {opening || r.nextAction ? (
        <div className={s.detailBlock}>
          <p className={s.detailLabel}>Opening question</p>
          {opening ? (
            <p className={s.opening} data-field="opening-question">
              <span className="sr-only">Opening question: </span>“{opening}”
            </p>
          ) : null}
          {r.nextAction ? <p className={`${s.detailText} muted`}>{r.nextAction}</p> : null}
        </div>
      ) : null}

      {r.evidence.length ? (
        // Every evidence row behind this match, grouped by source and excerpt (the original rows stay one click
        // away inside the list). Collapsed so Details stays scannable.
        <details className={`${s.detailWide} ${s.matchEvidence}`} data-field="evidence">
          <summary>
            <ChevronRight size={14} aria-hidden className={s.criteriaChevron} />
            Evidence ({plural(sourceCount(r.evidence), "source")})
          </summary>
          <GroupedEvidence evidence={r.evidence} sourceHeading="p" now={now} />
        </details>
      ) : null}

      <div className={s.detailBlock}>
        <p className={s.detailLabel}>Record</p>
        <div className={s.detailMeta}>
          <ProvenanceBadge provenance={r.provenance} date={r.provenance === "live" ? null : resultDate(r, dateFallback)} demo={f.isDemo} />
          {r.referenceOrgName ? (
            r.referenceBriefId ? (
              <Link href={briefHref(r.referenceBriefId)} className={s.metaLink}>
                Reference: {r.referenceOrgName}
              </Link>
            ) : (
              <span className="small muted">Reference: {r.referenceOrgName}</span>
            )
          ) : null}
          {r.matchKind === "existing_customer" && f.accountOwner ? <span className="small">Owner: {f.accountOwner}</span> : null}
          {r.alsoIn.map((a) => (
            <Link key={a.searchId} href={searchHref(a.searchId)} className={s.metaLink}>
              Also in: {a.searchName}
              {a.reviewStatus === "needs_review" ? ` (${RESULT_REVIEW_LABEL.needs_review.toLowerCase()})` : null}
            </Link>
          ))}
          {r.campaignIds.length ? (
            <span className="small muted inline" style={{ gap: 4 }}>
              <ListChecks size={13} aria-hidden />
              {r.campaignIds.length === 1 ? "In a campaign" : `In ${r.campaignIds.length} campaigns`}
            </span>
          ) : null}
        </div>
        {linked?.length ? (
          <ul className={s.linkedList}>
            {linked.map((l) => (
              <li key={l.id}>
                Same site, also listed as{" "}
                <Link href={facilityHref(l.facility.id, searchId)} className={s.metaLink}>
                  {l.facility.name}
                </Link>
                {l.whatHappens?.text ? <span className="muted"> — {l.whatHappens.text}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        <Link href={facilityHref(f.id, searchId)} className={s.metaLink} onClick={onRemember}>
          Open facility record<span className="sr-only">: {f.name}</span>
        </Link>
      </div>
    </div>
  );
}

function DetailsButton({ open, controls, name, onClick }: { open: boolean; controls: string; name: string; onClick: () => void }) {
  return (
    <button type="button" className={`btn btn-ghost btn-sm ${s.detailsBtn}`} aria-expanded={open} aria-controls={controls} onClick={onClick}>
      <ChevronDown size={15} aria-hidden className={s.detailsChevron} />
      Details<span className="sr-only"> for {name}</span>
    </button>
  );
}

export interface ResultRowProps {
  r: SearchResultView;
  selected: boolean;
  isLast: boolean;
  onToggle: () => void;
  /** Kept for older callers; rows no longer open on a whole-row click (the name link opens the record). */
  onOpen?: () => void;
  /** Name link click: remember the row (the link itself navigates). */
  onRemember: () => void;
  dateFallback: string | null;
  /** The saved search this row belongs to (the facility link carries it as ?from=search:<id>). */
  searchId?: string | null;
  /** Same-site records shown on this row (both evidence trails stay reachable). */
  linked?: SearchResultView[];
  /** Selected, shown although the current filters would hide it. */
  outsideFilters?: boolean;
  /**
   * Do not contact, or not inside the territory: the row is listed for the record (with that reason in its place and
   * route cells) but has no checkbox, so it can never be selected, counted or added to a campaign.
   */
  block?: ContactBlock | null;
  defaultExpanded?: boolean;
  now?: Date;
}

/** One match: checkbox · facility · why it fits · route and next step · Details (no checkbox for a blocked row). */
export function ResultRow({ r, selected, isLast, onToggle, onRemember, dateFallback, searchId, linked, outsideFilters, block, defaultExpanded, now }: ResultRowProps) {
  const [open, setOpen] = useState(!!defaultExpanded);
  const uid = useId();
  const detailsId = `row-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}-details`;
  const f = r.facility;
  const short = shortReasonText(r);
  const sc = claimScope(r, now);
  const scope = sc && sc.scope !== "site" ? sc : null;
  const sameSite = !linked?.length && f.linkedTo && f.linkedTo.facilityId !== f.id ? f.linkedTo : null;
  return (
    <li className={s.resultRow} data-selected={(!block && selected) || undefined} data-last={isLast || undefined} data-result={r.id} data-blocked={block ?? undefined}>
      <div className={s.rowLine}>
        {/* A <label>: the whole cell (not just the 18px box) toggles selection; it never opens the record. */}
        {block ? (
          <span className={s.checkCell} aria-hidden="true" />
        ) : (
          <label className={s.checkCell}>
            <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${f.name}`} />
          </label>
        )}

        <div className={s.rowCell} data-field="facility">
          <Link href={facilityHref(f.id, searchId)} className={s.facName} onClick={onRemember}>
            {f.name}
          </Link>
          <div className={s.facPlace}>{placeLine(r)}</div>
          {linked?.length ? <div className={s.facNote}>Same site also listed as {linked.map((l) => l.facility.name).join(", ")}</div> : null}
          {sameSite ? <div className={s.facNote}>Same site as {sameSite.name}</div> : null}
          {outsideFilters ? <div className={s.facNote}>Selected · outside these filters</div> : null}
        </div>

        <div className={s.rowCell} data-field="why">
          <span className="sr-only">Why it fits: </span>
          <p className={s.why}>
            {r.sharedWorkflow ? <span className={s.workflow}>{r.sharedWorkflow}</span> : null}
            {r.sharedWorkflow && short ? " — " : null}
            {short ?? (!r.sharedWorkflow ? <span className="faint">Match reason ?</span> : null)}
          </p>
          <div className={s.whyMeta}>
            <span className={s.kindTag}>{MATCH_KIND_LABEL[r.matchKind]}</span>
            {scope ? <ScopeChip scope={scope.scope} year={scope.year} /> : null}
          </div>
        </div>

        <div className={s.rowCell} data-field="route">
          <span className="sr-only">Route and next step: </span>
          <RouteBlock r={r} now={now} />
        </div>

        <DetailsButton open={open} controls={detailsId} name={f.name} onClick={() => setOpen((v) => !v)} />
      </div>
      <DetailsPanel r={r} id={detailsId} open={open} searchId={searchId} dateFallback={dateFallback} linked={linked} onRemember={onRemember} now={now} />
    </li>
  );
}

/** A row held for review: no checkbox; the reason and the source come first. */
export function ReviewRow({
  r,
  searchId,
  dateFallback,
  onRemember,
  linked,
  defaultExpanded,
  now,
}: {
  r: SearchResultView;
  searchId?: string | null;
  dateFallback: string | null;
  onRemember?: () => void;
  /** Same-site records folded onto this held row (named in Details, so no record disappears). */
  linked?: SearchResultView[];
  defaultExpanded?: boolean;
  now?: Date;
}) {
  const [open, setOpen] = useState(!!defaultExpanded);
  const uid = useId();
  const detailsId = `review-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}-details`;
  const f = r.facility;
  // An identity problem leads (with the question that resolves it), then a duplicate question; never a product claim.
  const held = heldReason(r);
  // The would-be kind is never shown as a settled classification: omitted for an identity hold, qualified otherwise.
  const kind = heldKindText(r, held);
  // The source behind what was found: what happens there, else the address line.
  const source = [whatHappensField(r), addressField(r)].find((c) => c?.source) ?? null;
  return (
    <li className={`${s.resultRow} ${s.reviewRow}`} data-result={r.id} data-review="needs_review" data-held={held.identity ? "identity" : held.duplicate ? "duplicate" : "evidence"}>
      <div className={s.rowLine}>
        <span className={s.checkCell} aria-hidden="true" />
        <div className={s.rowCell} data-field="facility">
          <Link href={facilityHref(f.id, searchId)} className={s.facName} onClick={onRemember}>
            {f.name}
          </Link>
          <div className={s.facPlace}>{placeLine(r)}</div>
        </div>
        <div className={s.rowCell} data-field="review-reason">
          <span className={s.reviewTag}>
            <CircleAlert size={14} aria-hidden />
            {RESULT_REVIEW_LABEL.needs_review}
          </span>
          <p className={s.why}>{held.lead}</p>
          {held.question ? (
            <p className={s.heldQuestion} data-field="identity-question">
              <span className={s.askLabel}>Ask first:</span> “{held.question}”
            </p>
          ) : null}
        </div>
        <div className={s.rowCell} data-field="route">
          {kind ? (
            <span className={s.kindTag} data-field="proposed-kind">
              {kind}
            </span>
          ) : null}
          {source?.source ? (
            <div className={s.routeNote}>
              <span className="sr-only">Source: </span>
              <ClaimSource source={source.source} quote={source.quote} retrievedAt={source.retrievedAt} now={now} />
            </div>
          ) : null}
        </div>
        <DetailsButton open={open} controls={detailsId} name={f.name} onClick={() => setOpen((v) => !v)} />
      </div>
      <DetailsPanel r={r} id={detailsId} open={open} searchId={searchId} dateFallback={dateFallback} linked={linked} onRemember={onRemember} held={held} now={now} />
    </li>
  );
}

/**
 * A row removed by validation, or rejected by a rep: kept (with its link) so the rep can see what was dropped and why.
 * One row per site: same-site records are named on it (both records and their evidence are kept).
 */
export function RemovedRow({ r, searchId, linked }: { r: SearchResultView; searchId?: string | null; linked?: SearchResultView[] }) {
  const f = r.facility;
  const rejected = isRepRejected(r);
  const reason = rejected ? rejectionReasonText(r) : reviewReasonText(r, "The evidence did not support this match.");
  return (
    <li className={s.removedRow} data-result={r.id} data-review={rejected ? "rep_rejected" : "unsupported"}>
      <Link href={facilityHref(f.id, searchId)} className={s.facName}>
        {f.name}
      </Link>
      <span className={s.facPlace}> · {placeLine(r)}</span>
      <p className={s.why}>
        <span className="strong">{rejected ? REJECTED_BY_REP_LABEL : RESULT_REVIEW_LABEL.unsupported}{reason ? ":" : "."}</span>
        {reason ? ` ${reason}` : null}
      </p>
      {linked?.length ? (
        <p className={s.facNote} data-field="same-site">
          Same site, also listed as{" "}
          {linked.map((l, i) => (
            <span key={l.id}>
              {i ? ", " : ""}
              <Link href={facilityHref(l.facility.id, searchId)} className={s.metaLink}>
                {l.facility.name}
              </Link>
            </span>
          ))}
        </p>
      ) : null}
    </li>
  );
}
