"use client";
/**
 * Match list rows. A collapsed row reads facility (name, city and zone) → why it fits (one fit sentence with its
 * document year, "Packing method unconfirmed" beside it when the packing step is unconfirmed, the match kind as a quiet
 * label) → contact route (the number, the routing line "Company line · Ask for the production or packing manager", and
 * "Number dated 2021" when the number's page is old). Everything else — exact address, what happens there with its
 * source, the full reason, unconfirmed items, the opening question, the route's basis and dates, the source index,
 * provenance, other saved searches and campaign membership — sits behind "Evidence & details". Targets are
 * independent: the checkbox label selects, the facility name opens the record, Evidence & details expands; there is no
 * whole-row click.
 *
 * Held rows have no checkbox. A named hold states its one missing fact and the yes/no question to ask first; a record
 * that is a page, not a business (directory, map, job posting) is headlined by its street and city, never the page
 * title, with where it was listed and "Name this business". An unresolved identity is never headlined as a plant and
 * never shows a plain match kind. Rows that are do not contact or not inside the territory read like eligible rows but
 * have no checkbox. Rows removed by validation, or rejected by a rep, are listed with their reason, one per site.
 * No numeric score is ever shown.
 */
import Link from "next/link";
import { useId, useState } from "react";
import { ChevronDown, ShieldBan } from "lucide-react";
import type { SearchResultView } from "@/lib/api-types";
import { FACILITY_TYPE_LABEL, type EvidenceScope, type Provenance } from "@/lib/types";
import {
  ASK_FIRST,
  CONTACT_ROUTE,
  DNC_LABEL,
  EVIDENCE_AND_DETAILS,
  LAST_OPENED,
  MATCH_KIND_LABEL,
  NAME_THIS_BUSINESS,
  NEEDS_A_NUMBER,
  NOT_CONFIRMED,
  OPENING_QUESTION,
  OPEN_FACILITY_RECORD,
  PACKING_UNCONFIRMED,
  PROVENANCE_LABEL,
  RESULT_REVIEW_LABEL,
  TYPE_STATED_ON_PAGE,
  WHAT_PAGE_LISTS,
  fmtDateWithYear,
  inCampaignLabel,
  listedOnLabel,
  routeAgeLabel,
  scopeLabel,
  territoryText,
  verifyOperatorLabel,
} from "@/lib/client/vocabulary";
import { operatorIfDistinct } from "@/lib/client/format";
import { Pill, ProvenanceBadge, Uncertain } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { briefHref, searchHref } from "./batchRows";
import { ClaimLine, ClaimSource, GroupedEvidence, ScopeChip } from "./Evidence";
import { placeOf } from "./labels";
import { addressField, fitText, openingQuestionText, routeCell, routeLineText, sourceDomain, splitRouteLine, whatHappensField } from "./matchFields";
import {
  REJECTED_BY_REP_LABEL,
  heldKindText,
  heldMissingFact,
  heldReason,
  heldVerifyQuestion,
  identitySourceOf,
  isRepRejected,
  rejectionReasonText,
  reviewReasonText,
  sourceRowHeadline,
  type ContactBlock,
  type HeldReason,
} from "./searchFilters";
import s from "./research.module.css";

/** Facility record link; `from` lets the record name the search the rep came from. */
export function facilityHref(facilityId: string, searchId?: string | null): string {
  const base = `/facilities/${encodeURIComponent(facilityId)}`;
  return searchId ? `${base}?from=${encodeURIComponent(`search:${searchId}`)}` : base;
}

/** A facility's entry in a campaign's call queue (B10: CallWorkbench reads ?f=). */
export function campaignEntryHref(campaignId: string, facilityId: string): string {
  return `/campaigns/${encodeURIComponent(campaignId)}?f=${encodeURIComponent(facilityId)}`;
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

/**
 * The scope chip beside the fit sentence. The server's fit line already carries the document year ("documented here in
 * 2022"), so only company-wide or unverified support gets a chip; an older payload keeps its historical chip.
 */
export function rowScope(r: Pick<SearchResultView, "whatHappens" | "fit">, now?: Date): ScopeOf | null {
  if (r.fit?.text) {
    const scope = r.fit.scope ?? claimScope(r, now)?.scope ?? null;
    return scope === "company" || scope === "unverified" ? { scope, year: r.fit.year } : null;
  }
  const sc = claimScope(r, now);
  return sc && sc.scope !== "site" ? sc : null;
}

/** "Oakland, CA · Alameda Point" for an eligible row (all inside the territory); others keep their territory status. */
function placeLine(r: SearchResultView, eligible = false): string {
  const f = r.facility;
  if (eligible && f.territoryStatus === "inside") return [placeOf(f.city, f.state), f.territoryZone?.trim() || null].filter(Boolean).join(" · ");
  return [placeOf(f.city, f.state), territoryText(f.territoryStatus, f.territoryZone)].filter(Boolean).join(" · ");
}

/** The routing line, with its ask-for part marked (data-field="ask-for") for the guide and scripts. */
function RouteLine({ line }: { line: string }) {
  const { route, ask } = splitRouteLine(line);
  return (
    <div className={s.routeLine} data-field="route-line">
      {route ? <span className={s.routeType}>{route}</span> : null}
      {route && ask ? <span className={s.routeType}> · </span> : null}
      {ask ? (
        <span className={s.askFor} data-field="ask-for">
          {ask}
        </span>
      ) : null}
    </div>
  );
}

/** Contact route: the number, the routing line and the number's age; "Needs a number" with who to ask for; DNC. */
function RouteBlock({ r, now }: { r: SearchResultView; now?: Date }) {
  const route = routeCell(r, now);
  const line = routeLineText(r);
  const age = routeAgeLabel(r.bestRoute?.datedAt, now);
  if (route.kind === "dnc") {
    return (
      <Pill tone="bad" icon={ShieldBan}>
        {DNC_LABEL}
      </Pill>
    );
  }
  if (route.kind === "needs_number") {
    return (
      <>
        <span data-field="needs-number">
          <Uncertain>{NEEDS_A_NUMBER}</Uncertain>
        </span>
        {line ? <RouteLine line={line} /> : null}
      </>
    );
  }
  return (
    <>
      {route.phone ? <div className={s.phone}>{route.phone}</div> : null}
      {line ? <RouteLine line={line} /> : route.typeLabel ? <div className={s.routeType}>{route.typeLabel}</div> : null}
      {age ? (
        <span className={s.routeAge} data-field="route-age">
          <Uncertain>{age}</Uncertain>
        </span>
      ) : null}
    </>
  );
}

/** Everything behind "Evidence & details": exact address, what happens, full reason, route, question, sources, record. */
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
  const identity = !!held?.identity;
  // An identity hold asks its identity question on the row line; no packing opener is offered until the site is known.
  const opening = identity ? null : asked;
  const scope = identity ? ({ scope: "unverified", year: null } as ScopeOf) : claimScope(r, now);
  const route = routeCell(r, now);
  // An unresolved identity has one next step: verify who operates the address (never a route or a role to ask for).
  const nextStep = identity ? verifyOperatorLabel([f.addressLine, f.city].filter(Boolean).join(", ") || null) : (route.note ?? r.nextAction?.trim() ?? null);
  const sameSite = !linked?.length && f.linkedTo && f.linkedTo.facilityId !== f.id ? f.linkedTo : null;
  const campaigns = r.campaigns ?? [];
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
        <p className={s.detailLabel}>{identity ? TYPE_STATED_ON_PAGE : "Site"}</p>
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
        <p className={s.detailLabel}>{identity ? WHAT_PAGE_LISTS : "What happens there"}</p>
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
          <div className={s.unconfirmed} role="group" aria-label={NOT_CONFIRMED}>
            <span className={s.detailLabel}>{NOT_CONFIRMED}:</span>
            {r.unconfirmed.map((u) => (
              <Uncertain key={u}>{u.replace(/\s*\?\s*$/, "")}</Uncertain>
            ))}
          </div>
        ) : null}
      </div>

      {route.basis || nextStep ? (
        <div className={s.detailBlock} data-field="contact-route">
          <p className={s.detailLabel}>{CONTACT_ROUTE}</p>
          {route.basis ? <p className={s.detailText}>{[route.typeLabel, route.basis].filter(Boolean).join(" · ")}</p> : null}
          {nextStep ? <p className={`${s.detailText} muted`}>{nextStep}</p> : null}
        </div>
      ) : null}

      {opening ? (
        <div className={s.detailBlock} data-field="opening">
          <p className={s.detailLabel}>{OPENING_QUESTION}</p>
          {r.fit?.caveat ? (
            <span data-field="packing-caveat">
              <Uncertain>{r.fit.caveat || PACKING_UNCONFIRMED}</Uncertain>
            </span>
          ) : null}
          {/* Verbatim from the shared, guarded path (decision 6): the row never rewrites the question. */}
          <p className={s.opening} data-field="opening-question">
            <span className="sr-only">{OPENING_QUESTION}: </span>“{opening}”
          </p>
        </div>
      ) : null}

      {r.evidence.length ? (
        // The source index, open at the first level: one row per source; excerpts open per source (Evidence.tsx).
        <div className={`${s.detailWide} ${s.matchEvidence}`} data-field="evidence">
          <p className={s.detailLabel}>Sources</p>
          <GroupedEvidence evidence={r.evidence} sourceHeading="p" collapsedSources now={now} />
        </div>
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
          {/* Named campaigns link from the row line itself; older payloads only carry ids. */}
          {!campaigns.length && r.campaignIds.length ? (
            <span className="small muted">{r.campaignIds.length === 1 ? "In a campaign" : `In ${r.campaignIds.length} campaigns`}</span>
          ) : null}
        </div>
        {linked?.length ? (
          <ul className={s.linkedList} data-field="same-site">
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
        {sameSite ? <p className={s.facNote}>Same site as {sameSite.name}</p> : null}
        <Link href={facilityHref(f.id, searchId)} className={s.metaLink} onClick={onRemember}>
          {OPEN_FACILITY_RECORD}
          <span className="sr-only">: {f.name}</span>
        </Link>
      </div>
    </div>
  );
}

/** The row disclosure: one text button, "Evidence & details" (its chevron is the disclosure cue). */
function DetailsButton({ open, controls, name, onClick }: { open: boolean; controls: string; name: string; onClick: () => void }) {
  return (
    <button type="button" className={`text-button ${s.detailsBtn}`} aria-expanded={open} aria-controls={controls} onClick={onClick} data-action="evidence-details">
      {EVIDENCE_AND_DETAILS}
      <span className="sr-only"> for {name}</span>
      <ChevronDown size={ICON} aria-hidden className={s.detailsChevron} />
    </button>
  );
}

/** "Saved public record · Nov 18, 2026" when the row's evidence came from somewhere other than the list's own run. */
function rowProvenanceText(r: SearchResultView, listProvenance: Provenance | null | undefined, dateFallback: string | null): string | null {
  if (!listProvenance || r.provenance === listProvenance) return null;
  const label = PROVENANCE_LABEL[r.provenance] ?? r.provenance;
  const date = fmtDateWithYear(resultDate(r, dateFallback));
  return date ? `${label} · ${date}` : label;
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
  /** Same-site records shown on this row (both evidence trails stay reachable, in Evidence & details). */
  linked?: SearchResultView[];
  /** Selected, shown although the current filters would hide it. */
  outsideFilters?: boolean;
  /**
   * Do not contact, or not inside the territory: the row is listed for the record (with that reason in its place and
   * route cells) but has no checkbox, so it can never be selected, counted or added to a campaign.
   */
  block?: ContactBlock | null;
  /** The list's own provenance: a row whose evidence came from elsewhere (saved records in a live search) says so. */
  listProvenance?: Provenance | null;
  defaultExpanded?: boolean;
  now?: Date;
}

/** One match: checkbox · facility · why it fits · contact route · Evidence & details (no checkbox for a blocked row). */
export function ResultRow({ r, selected, isLast, onToggle, onRemember, dateFallback, searchId, linked, outsideFilters, block, listProvenance, defaultExpanded, now }: ResultRowProps) {
  const [open, setOpen] = useState(!!defaultExpanded);
  const uid = useId();
  const detailsId = `row-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}-details`;
  const f = r.facility;
  const fit = fitText(r);
  const scope = rowScope(r, now);
  const provenance = rowProvenanceText(r, listProvenance, dateFallback);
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
          <div className={s.facPlace}>{placeLine(r, !block)}</div>
          {provenance ? (
            <div className={s.facNote} data-field="row-provenance">
              {provenance}
            </div>
          ) : null}
          {/* Already in an active campaign (K19): its queue entry, one action away. */}
          {r.campaigns?.length ? (
            <div className={s.facNote} data-field="in-campaign">
              {r.campaigns.map((c, i) => (
                <span key={c.id}>
                  {i ? ", " : ""}
                  <Link href={campaignEntryHref(c.id, f.linkedTo?.facilityId ?? f.id)} className={s.metaLink}>
                    {inCampaignLabel(c.name)}
                  </Link>
                </span>
              ))}
            </div>
          ) : null}
          {isLast ? (
            <div className={s.lastOpened} data-field="last-opened">
              {LAST_OPENED}
            </div>
          ) : null}
          {outsideFilters ? <div className={s.facNote}>Selected · outside these filters</div> : null}
        </div>

        <div className={s.rowCell} data-field="why">
          <span className="sr-only">Why it fits: </span>
          <p className={s.why} data-field="fit">
            {fit.workflow ? <span className={s.workflow}>{fit.workflow}</span> : null}
            {fit.workflow && fit.text ? " — " : null}
            {fit.text ?? (!fit.workflow ? <span className="faint">Match reason ?</span> : null)}
          </p>
          {r.fit?.caveat ? (
            <span className={s.caveat} data-field="packing-caveat">
              <Uncertain>{r.fit.caveat}</Uncertain>
            </span>
          ) : null}
          <div className={s.whyMeta}>
            <span className="tag" data-field="match-kind">
              {MATCH_KIND_LABEL[r.matchKind]}
            </span>
            {scope ? <ScopeChip scope={scope.scope} year={scope.year} /> : null}
          </div>
        </div>

        <div className={s.rowCell} data-field="route">
          <span className="sr-only">Contact route: </span>
          <RouteBlock r={r} now={now} />
        </div>

        <DetailsButton open={open} controls={detailsId} name={f.name} onClick={() => setOpen((v) => !v)} />
      </div>
      <DetailsPanel r={r} id={detailsId} open={open} searchId={searchId} dateFallback={dateFallback} linked={linked} onRemember={onRemember} now={now} />
    </li>
  );
}

/**
 * A named business held for review: no checkbox; the one missing fact and the question to ask first come first, then the
 * proposed kind (never a settled one) and the source. Full reasons sit in Evidence & details.
 */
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
  /** Same-site records folded onto this held row (named in Evidence & details, so no record disappears). */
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
  const missing = heldMissingFact(r, held);
  const question = heldVerifyQuestion(r, held);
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
          <span className={s.reviewTag}>{RESULT_REVIEW_LABEL.needs_review}</span>
          <p className={s.why} data-field="missing-fact">
            {missing}
          </p>
          {question ? (
            <p className={s.heldQuestion} data-field="verify-question">
              <span className={s.askLabel}>{ASK_FIRST}</span> “{question}”
            </p>
          ) : null}
        </div>
        <div className={s.rowCell} data-field="route">
          {kind ? (
            <span className="tag" data-field="proposed-kind">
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
 * A page that lists businesses (directory, map, job posting), not a business: headlined by its street and city (never
 * the page title, never a plant), with where it was listed (the source link), the question to ask first, and "Name this
 * business" → the facility record (where the rep names, links or rejects it). No kind tag, no phone.
 */
export function SourceRow({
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
  linked?: SearchResultView[];
  defaultExpanded?: boolean;
  now?: Date;
}) {
  const [open, setOpen] = useState(!!defaultExpanded);
  const uid = useId();
  const detailsId = `source-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}-details`;
  const f = r.facility;
  const held = heldReason(r);
  const question = heldVerifyQuestion(r, held);
  const page = identitySourceOf(r);
  const headline = sourceRowHeadline(r);
  const listed = page ? listedOnLabel(sourceDomain({ domain: page.domain, url: page.url, title: page.title }), page.title) : null;
  return (
    <li className={`${s.resultRow} ${s.reviewRow}`} data-result={r.id} data-review="needs_review" data-held="source">
      <div className={s.rowLine}>
        <span className={s.checkCell} aria-hidden="true" />
        <div className={s.rowCell} data-field="facility">
          <span className={s.sourceHeadline}>{headline}</span>
          {listed ? (
            <div className={s.facPlace}>
              {/^https?:\/\//.test(page!.url) ? (
                <a href={page!.url} target="_blank" rel="noopener noreferrer nofollow" className={s.metaLink}>
                  {listed}
                  <span className="sr-only"> (opens in new tab)</span>
                </a>
              ) : (
                listed
              )}
            </div>
          ) : null}
        </div>
        <div className={s.rowCell} data-field="review-reason">
          {question ? (
            <p className={s.heldQuestion} data-field="verify-question">
              <span className={s.askLabel}>{ASK_FIRST}</span> “{question}”
            </p>
          ) : (
            <p className={s.why} data-field="missing-fact">
              {heldMissingFact(r, held)}
            </p>
          )}
        </div>
        <div className={s.rowCell} data-field="route">
          <Link href={facilityHref(f.id, searchId)} className={s.metaLink} onClick={onRemember} data-action="name-business">
            {NAME_THIS_BUSINESS}
            <span className="sr-only">: {headline}</span>
          </Link>
        </div>
        <DetailsButton open={open} controls={detailsId} name={headline} onClick={() => setOpen((v) => !v)} />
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
