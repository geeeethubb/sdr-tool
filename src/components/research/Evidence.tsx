"use client";
/**
 * Evidence display shared by briefs, saved searches and facility detail. Quotes come from fetched pages or
 * imports: untrusted data, rendered as plain text only (text nodes and title tooltips, never HTML).
 *
 * Dates: every date carries its year. With `dates="kind"` a source chip also says what the date is (page date,
 * "Documented in 2022" for an old record, retrieval, rep confirmation) via vocabulary.evidenceDates.
 * Scope (this site / company-wide / historical / unverified) and acceptance (weak evidence) are labeled in words
 * beside the claim; rejected evidence is never shown as support for a line.
 *
 * Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md UB5, UB6, decision 9):
 * - GroupedEvidence is a source index built by sourceIndex() (src/lib/client/sources.ts): one row per document
 *   (identical URLs grouped), each excerpt once with what it supports, the quotation (or a readable description of a
 *   scraped link or page metadata, the exact original one click away), its caveats in words, the document date apart
 *   from the retrieval date, and the original URL. Research notes (stored questions) are listed apart, never as an
 *   excerpt. `collapsedSources` closes each source into one summary row (brief, facility).
 * - A claim attribution ("Publisher · year", the document year) links to the exact excerpt: it opens the source and
 *   the Evidence disclosure, focuses the excerpt, and the excerpt offers "Back to <claim>". Both moves go through
 *   location.hash, so browser Back returns as well. Which claim the rep came from is remembered per page (in its
 *   SourceIndexProvider), so it never follows the rep to another page.
 */
import { Fragment, createContext, useContext, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { CitedText, EvidenceAcceptance, EvidenceScope, EvidenceStatus, Provenance } from "@/lib/types";
import type { EvidenceView, SourceView } from "@/lib/api-types";
import { EvidenceBadge, ProvenanceBadge, Uncertain } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { openHashTarget } from "@/components/ui/hashTarget";
import {
  DOCUMENT_DATE,
  EXACT_SOURCE_TEXT,
  NOT_USED_AS_SUPPORT,
  ORIGINAL,
  PROVENANCE_LABEL,
  RESEARCH_NOTES,
  RETRIEVED,
  SHOWN_WITHOUT_FORMATTING,
  UNVERIFIED,
  backToClaimLabel,
  claimAttributionName,
  excerptCountLabel,
  fmtDateWithYear,
  scopeLabel,
  supportsLabel,
} from "@/lib/client/vocabulary";
import {
  claimAnchorId,
  claimAttribution,
  documentYear,
  sourceIndex,
  type SourceExcerpt,
  type SourceIndex,
  type SourceIndexEntry,
} from "@/lib/client/sources";
import { shortClaimDate, sourceDomain, sourceTooltip, type ClaimView } from "./matchFields";
import { citedAcceptance, citedEvidence, citedScope, sourceDatesText } from "./briefContent";
import s from "./Evidence.module.css";

/**
 * "short": domain · one date with its kind and year (default: "Retrieved Nov 18, 2026", or "Dated Sep 20, 2022" when
 * only the page date is known). "kind": domain · every date with its kind ("Documented in 2022 · Retrieved …").
 */
export type DateStyle = "short" | "kind";

/* ------------------------------------------------------------------ */
/* Claim → excerpt focus                                               */
/* ------------------------------------------------------------------ */

/** The source index of the page's evidence, so a claim attribution can find its excerpt. Pages provide it. */
const SourceIndexContext = createContext<SourceIndex | null>(null);

/** The claim the rep came from, while its excerpt is focused. */
export interface ClaimFocus {
  anchor: string;
  claimId: number;
  label: string;
}

/**
 * The claim → excerpt focus memory of ONE page (a brief, a facility record). It lives in that page's
 * SourceIndexProvider, never in module state: claim numbers (#claim-<n>) and excerpt anchors (#ex-<evidence id>) are
 * per page and the same evidence row can sit on a brief and on its facility record, so a focus set on one page must
 * not offer "Back to <claim>" on the next one after a client-side navigation.
 */
export interface ClaimFocusStore {
  get(): ClaimFocus | null;
  set(next: ClaimFocus | null): void;
  subscribe(listener: () => void): () => void;
}

export function createClaimFocusStore(): ClaimFocusStore {
  let current: ClaimFocus | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next) {
      current = next;
      for (const l of listeners) l();
    },
    subscribe(l) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

const ClaimFocusContext = createContext<ClaimFocusStore | null>(null);
const NO_CLAIM_FOCUS: ClaimFocusStore = { get: () => null, set: () => {}, subscribe: () => () => {} };

/**
 * Provides the page's source index to the claim attributions inside it, and the page's own claim-focus memory (created
 * with the provider and gone with it). `claimFocus` hands in a store instead (tests; a page that must keep one).
 */
export function SourceIndexProvider({ index, children, claimFocus }: { index: SourceIndex; children: ReactNode; claimFocus?: ClaimFocusStore }) {
  const [own] = useState(createClaimFocusStore);
  return (
    <SourceIndexContext.Provider value={index}>
      <ClaimFocusContext.Provider value={claimFocus ?? own}>{children}</ClaimFocusContext.Provider>
    </SourceIndexContext.Provider>
  );
}

function useClaimFocus(): ClaimFocus | null {
  const store = useContext(ClaimFocusContext) ?? NO_CLAIM_FOCUS;
  // The store belongs to this page's provider, so the server snapshot is the same per-page value (empty on first render).
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Move to an in-page target through location.hash (so browser Back returns) and focus it now. */
function goToHash(e: MouseEvent<HTMLAnchorElement>, id: string) {
  if (typeof window === "undefined") return;
  e.preventDefault();
  if (window.location.hash !== `#${id}`) window.location.hash = id;
  openHashTarget(id);
}

/**
 * "Nevada board packet · 2025": the publisher and the document year (never a retrieval year), linked to the exact
 * excerpt. The title and the accessible name carry both date kinds. No icon: the underline is the one cue.
 */
function AttributionLink({ attr, claimId, claimLabel }: { attr: { text: string; title: string; anchor: string }; claimId?: number; claimLabel?: string | null }) {
  const focus = useContext(ClaimFocusContext);
  return (
    <a
      id={claimId != null ? claimAnchorId(claimId) : undefined}
      href={`#${attr.anchor}`}
      className={s.attribution}
      data-field="claim-attribution"
      title={attr.title}
      aria-label={claimAttributionName(attr.text, attr.title)}
      onClick={(e) => {
        if (claimId != null) focus?.set({ anchor: attr.anchor, claimId, label: claimLabel ?? "" });
        goToHash(e, attr.anchor);
      }}
    >
      {attr.text}
    </a>
  );
}

/**
 * A claim attribution on its own ("City of Alameda · 2022"), for a line that is not a CitedText (the facility's fit
 * line). Needs a SourceIndexProvider above; renders nothing when none of the ids is in the index.
 */
export function ClaimAttribution({ evidenceIds, claimId, claimLabel }: { evidenceIds: readonly string[]; claimId?: number; claimLabel?: string | null }) {
  const index = useContext(SourceIndexContext);
  const attr = index ? claimAttribution(evidenceIds, index) : null;
  return attr ? <AttributionLink attr={attr} claimId={claimId} claimLabel={claimLabel} /> : null;
}

/**
 * Clickable source beside a factual line: domain + date. The default shows the retrieval date (the claim's own
 * evidence date when it has one, else the source's) with its kind and year; `dates="kind"` shows the page date and
 * the retrieval or confirmation date, each with its kind. The exact quote, page title and dates sit in the tooltip.
 * `attribution="short"` (with `evidenceId` and a SourceIndexProvider above) is the claim attribution instead.
 */
export function ClaimSource({
  source,
  quote,
  retrievedAt,
  dates = "short",
  field,
  status,
  observedAt,
  now,
  attribution = "full",
  claimId,
  evidenceId,
  claimLabel,
}: {
  source: SourceView;
  quote?: string | null;
  retrievedAt?: string | null;
  dates?: DateStyle;
  /** Evidence field (equipment, work_step, …): an old source about these reads "Documented in YYYY". */
  field?: string | null;
  /** Evidence status: rep- or call-confirmed rows read "Confirmed by rep …" instead of "Retrieved …". */
  status?: EvidenceStatus | null;
  observedAt?: string | null;
  now?: Date;
  /** "short" = "Publisher · year" claim attribution that focuses the excerpt (UB6). Absent = the full source chip. */
  attribution?: "full" | "short";
  /** The claim number this source belongs to (claimAnchorId), for "Back to claim". */
  claimId?: number;
  /** The evidence row behind the claim (short attribution). */
  evidenceId?: string | null;
  /** The claim's words, for "Back to <claim>". */
  claimLabel?: string | null;
}) {
  const index = useContext(SourceIndexContext);
  if (attribution === "short" && index && evidenceId) {
    const attr = claimAttribution([evidenceId], index);
    if (attr) return <AttributionLink attr={attr} claimId={claimId} claimLabel={claimLabel} />;
  }
  const domain = sourceDomain(source);
  const tip = sourceTooltip(source, quote ?? null, retrievedAt);
  const dateText = dates === "kind" ? sourceDatesText(source, { retrievedAt, field, status, observedAt, now }) : shortClaimDate(source, retrievedAt);
  const body = (
    <>
      <span className={s.claimDomain}>{domain}</span>
      {dateText ? <span className={`tnum ${dates === "kind" ? s.dateKind : "nowrap"}`}> · {dateText}</span> : null}
    </>
  );
  if (!/^https?:\/\//i.test(source.url)) {
    return (
      <span className={s.claimSource} title={tip}>
        {body}
      </span>
    );
  }
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className={s.claimSource} title={tip}>
      {body}
      <span className="sr-only">(source, opens in new tab)</span>
    </a>
  );
}

/**
 * After a real value no source supports: the shared amber words (UNVERIFIED, decision 10, V10), the same as a
 * hypothesis's EvidenceBadge on the brief, the facility record and Calls. Never a grey "?" after a value; the visible
 * "?" is kept for a blank value inside a fact table.
 */
export function UnverifiedMark() {
  return <Uncertain>{UNVERIFIED}</Uncertain>;
}

/** What the evidence supports, in words: "This site", "Company-wide", "Historical (2022)", "Unverified". */
export function ScopeChip({ scope, year }: { scope: EvidenceScope; year?: number | null }) {
  return (
    <span className={`${s.scope} ${scope === "unverified" ? s.scopeUnverified : scope === "historical" ? s.scopeHistorical : ""}`} data-scope={scope}>
      {scopeLabel(scope, year)}
    </span>
  );
}

/**
 * Weak evidence is shown but labeled; rejected evidence is kept for audit and labeled as not used. `showReason` writes
 * the reason out in words ("Weak evidence: Own-site menu link"); otherwise it is announced and in the tooltip.
 */
export function AcceptanceNote({ acceptance, reason, showReason }: { acceptance: EvidenceAcceptance | null | undefined; reason?: string | null; showReason?: boolean }) {
  if (!acceptance || acceptance === "accepted") return null;
  const words = acceptance === "weak" ? "Weak evidence" : NOT_USED_AS_SUPPORT;
  return (
    <span className={`${s.acceptance} ${acceptance === "rejected" ? s.acceptanceRejected : ""}`} data-acceptance={acceptance} title={reason ?? undefined}>
      {reason && showReason ? `${words}: ${reason}` : words}
      {reason && !showReason ? <span className="sr-only">: {reason}</span> : null}
    </span>
  );
}

/** A factual line with its source beside it; without a source the value stays plain and amber "Unverified" follows it. */
export function ClaimLine({
  claim,
  className,
  dates,
  scope,
  now,
}: {
  claim: ClaimView;
  className?: string;
  dates?: DateStyle;
  /** Optional scope chip ("This site", "Historical (2022)") beside the line. */
  scope?: { scope: EvidenceScope; year?: number | null } | null;
  now?: Date;
}) {
  return (
    <div className={`${s.claim} ${className ?? ""}`}>
      <span className={s.claimText}>{claim.text}</span>
      {!claim.verified ? (
        <>
          {" "}
          <UnverifiedMark />
        </>
      ) : null}
      {scope && claim.verified ? <ScopeChip scope={scope.scope} year={scope.year} /> : null}
      {claim.source ? <ClaimSource source={claim.source} quote={claim.quote} retrievedAt={claim.retrievedAt} dates={dates} now={now} /> : null}
    </div>
  );
}

/**
 * One cited sentence with its status and the sources behind it (domain + date, clickable). Hypotheses carry the
 * amber "Unverified" badge once, after the sentence. A verified line also shows its scope; a line supported only by
 * weak evidence says so. Rejected rows never appear as its sources. `attribution="short"` (inside a
 * SourceIndexProvider) shows one "Publisher · year" attribution that focuses the exact excerpt instead.
 */
export function CitedLine({
  cited,
  strong,
  evidence,
  dates,
  now,
  maxSources = 2,
  attribution = "full",
  claimId,
}: {
  cited: CitedText;
  strong?: boolean;
  evidence?: Map<string, EvidenceView>;
  dates?: DateStyle;
  now?: Date;
  maxSources?: number;
  /** "short" = "Publisher · year" claim attribution (UB6). Absent = the full source chips. */
  attribution?: "full" | "short";
  /** The claim number (claimAnchorId) the attribution returns to. */
  claimId?: number;
}) {
  const index = useContext(SourceIndexContext);
  if (!cited.text) return null;
  const rows = evidence ? citedEvidence(cited.evidenceIds, evidence, maxSources) : [];
  const scope = evidence && cited.status !== "hypothesis" ? citedScope(cited, evidence) : null;
  const acceptance = evidence ? citedAcceptance(cited, evidence) : null;
  const attr = attribution === "short" && index && rows.length ? claimAttribution(rows.map((e) => e.id), index) : null;
  return (
    <p className={s.cited}>
      <span className={strong ? "strong" : undefined}>{cited.text}</span> <EvidenceBadge status={cited.status} />
      {scope ? (
        <>
          {" "}
          <ScopeChip scope={scope.scope} year={scope.year} />
        </>
      ) : null}
      {acceptance === "weak" || acceptance === "rejected" ? (
        <>
          {" "}
          <AcceptanceNote acceptance={acceptance} />
        </>
      ) : null}
      {attr ? (
        <>
          {"  "}
          <span className={s.citedSource}>
            <AttributionLink attr={attr} claimId={claimId} claimLabel={cited.text} />
          </span>
        </>
      ) : (
        /* nbsp + space: a gap on the same line, and a wrapped source starts flush with the text (no indent). */
        rows.map((e) => (
          <Fragment key={e.source!.url}>
            {"  "}
            <span className={s.citedSource}>
              <ClaimSource
                source={e.source!}
                quote={e.quote}
                retrievedAt={e.retrievedAt ?? null}
                dates={dates}
                field={e.field}
                status={e.status}
                observedAt={e.observedAt}
                now={now}
              />
            </span>
          </Fragment>
        ))
      )}
      {evidence && !rows.length && cited.status !== "hypothesis" ? (
        <>
          {"  "}
          <span className={`${s.citedSource} small faint`}>No source link saved</span>
        </>
      ) : null}
    </p>
  );
}

/**
 * Source title (or domain) with its dates in words; used in evidence lists. `withDomain` adds the domain after a
 * title (a source-group header). Without a field, an old page reads "Documented in YYYY" (what it documented then).
 */
function SourceRef({
  e,
  now,
  withDomain,
  title: titleOverride,
}: {
  e: Pick<EvidenceView, "source" | "retrievedAt" | "field" | "status" | "observedAt" | "quote">;
  now?: Date;
  withDomain?: boolean;
  /** A readable title for a generic page title ("Contact page · domain"). */
  title?: string | null;
}) {
  if (!e.source) {
    return (
      <span>
        No source link · {e.status === "rep_confirmed" || e.status === "call_confirmed" ? sourceDatesText(null, { status: e.status, observedAt: e.observedAt, now }) : `Recorded ${fmtDateWithYear(e.observedAt) ?? "date unknown"}`}
      </span>
    );
  }
  const domain = sourceDomain(e.source);
  const title = titleOverride?.trim() || e.source.title?.trim() || null;
  const label = title || domain;
  const dates = sourceDatesText(e.source, { retrievedAt: e.retrievedAt, field: withDomain ? null : e.field, status: e.status, observedAt: e.observedAt, now });
  const http = /^https?:\/\//i.test(e.source.url);
  const tip = sourceTooltip(e.source, e.quote ?? null, e.retrievedAt);
  return (
    <span className={s.sourceRef}>
      {http ? (
        <a href={e.source.url} target="_blank" rel="noopener noreferrer nofollow" title={tip} className={s.sourceLink}>
          <span className={s.sourceTitle}>{label}</span>
          <span className="sr-only">(opens in new tab)</span>
        </a>
      ) : (
        <span className={s.sourceTitle} title={tip}>
          {label}
        </span>
      )}
      {withDomain && title && domain && domain !== title && !title.includes(domain) ? <span className={s.sourceDomain}> · {domain}</span> : null}
      <span className="tnum"> · {dates}</span>
    </span>
  );
}

export function EvidenceItem({ e, now }: { e: EvidenceView; now?: Date }) {
  return (
    <li className={s.evidenceItem}>
      <div className={s.evidenceHead}>
        <span className={s.evidenceClaim}>{e.claim}</span>
        <span className="inline">
          <EvidenceBadge status={e.status} />
          {e.scope && e.status !== "hypothesis" ? <ScopeChip scope={e.scope} year={e.scope === "historical" ? documentYear(e.source?.publishedAt) : null} /> : null}
          <AcceptanceNote acceptance={e.acceptance} reason={e.acceptanceReason} />
          <ProvenanceBadge provenance={e.provenance} />
        </span>
      </div>
      {e.quote ? <blockquote className={`quote ${s.evidenceQuote}`}>{e.quote}</blockquote> : null}
      <div className={`${s.evidenceMeta} small`}>
        {/* The claim's own retrieval date (live research) wins over the source row's first retrieval date. */}
        <SourceRef e={e} now={now} />
      </div>
    </li>
  );
}

/** Claim-level evidence list: claim, quote, status, scope, source link + dates with their kind, provenance. */
export function EvidenceList({ evidence, empty = "No evidence saved.", now }: { evidence: EvidenceView[]; empty?: string; now?: Date }) {
  if (evidence.length === 0) return <p className="small muted">{empty}</p>;
  return (
    <ul className={s.evidenceList}>
      {evidence.map((e) => (
        <EvidenceItem key={e.id} e={e} now={now} />
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Source index                                                        */
/* ------------------------------------------------------------------ */

const lowerFirst = (t: string) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);

/** "Dated Aug 7, 2025" | "Page date unknown": the document date, never a retrieval date. */
function documentDateWords(publishedAt: string | null): string {
  const d = fmtDateWithYear(publishedAt);
  return d ? `Dated ${d}` : "Page date unknown";
}

/** "Saved public record" | "Saved public record, Live research". */
function provenanceWords(p: readonly Provenance[]): string {
  return p.map((x) => PROVENANCE_LABEL[x] ?? x).join(", ");
}

/**
 * The source facts line inside an open source: "Document date: Aug 7, 2025 · Retrieved: Nov 18, 2026 (saved public
 * record); re-read Nov 19, 2026 (live research)".
 */
function SourceFacts({ entry }: { entry: SourceIndexEntry }) {
  const doc = fmtDateWithYear(entry.publishedAt) ?? "Page date unknown";
  const reads = entry.retrievals.map((r, i) => `${i === 0 ? "" : "re-read "}${fmtDateWithYear(r.at) ?? r.at} (${lowerFirst(PROVENANCE_LABEL[r.provenance] ?? r.provenance)})`);
  const http = /^https?:\/\//i.test(entry.url) ? entry.url : null;
  return (
    <div className={s.sourceFacts}>
      <p className="tnum" data-field="source-dates">
        {DOCUMENT_DATE}: {doc}
        {reads.length ? ` · ${RETRIEVED}: ${reads.join("; ")}` : null}
      </p>
      {http ? (
        <p className={s.original}>
          {ORIGINAL}:{" "}
          <a href={http} target="_blank" rel="noopener noreferrer nofollow" className={s.sourceLink}>
            <span className={s.originalUrl}>{http}</span>
          </a>{" "}
          <span className="small muted">(opens in new tab)</span>
        </p>
      ) : null}
    </div>
  );
}

/** The claims one excerpt supports: one line per distinct claim (the strongest status wins). */
function ExcerptClaims({ rows }: { rows: EvidenceView[] }) {
  const claims = new Map<string, EvidenceView>();
  for (const r of rows) {
    const k = r.claim.replace(/\s+/g, " ").trim().toLowerCase();
    const prev = claims.get(k);
    if (!prev || (prev.status === "hypothesis" && r.status !== "hypothesis")) claims.set(k, r);
  }
  return (
    <div className={s.supports}>
      <span className={s.supportsLabel}>Supports</span>
      <ul className={s.claimList}>
        {[...claims.values()].map((r) => (
          <li key={r.id} className={s.claimItem}>
            <span>{r.claim}</span> <EvidenceBadge status={r.status} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The quotation, or a readable description of a scraped link or page metadata with the exact original on demand. */
function ExcerptText({ ex }: { ex: SourceExcerpt }) {
  const r = ex.readable;
  if (!ex.quote.trim()) return <p className="small muted">No excerpt saved</p>;
  if (!r.changed) return <blockquote className={`quote ${s.evidenceQuote}`}>{ex.quote}</blockquote>;
  return (
    <>
      {r.kind === "markdown" ? (
        <blockquote className={`quote ${s.evidenceQuote}`}>{r.text}</blockquote>
      ) : (
        <p className={s.readable} data-excerpt-kind={r.kind}>
          {r.text}
        </p>
      )}
      <p className={s.formatNote}>
        {r.label && r.kind === "markdown" ? `${r.label} · ` : ""}
        {SHOWN_WITHOUT_FORMATTING}
      </p>
      <details className={s.exact}>
        <summary>
          <ChevronRight size={ICON} aria-hidden className={s.chevron} />
          {EXACT_SOURCE_TEXT}
        </summary>
        <pre className={`quote ${s.exactText}`}>{r.original}</pre>
      </details>
    </>
  );
}

/** Scope and acceptance of an excerpt's rows, in words (never tooltip-only). */
function ExcerptCaveats({ rows }: { rows: EvidenceView[] }) {
  const scopes = new Map<string, { scope: EvidenceScope; year: number | null }>();
  for (const r of rows) {
    if (!r.scope || r.status === "hypothesis") continue;
    const year = r.scope === "historical" ? documentYear(r.source?.publishedAt) : null;
    scopes.set(`${r.scope}|${year ?? ""}`, { scope: r.scope, year });
  }
  const acceptance = new Map<string, { acceptance: EvidenceAcceptance; reason: string | null }>();
  for (const r of rows) {
    if (!r.acceptance || r.acceptance === "accepted") continue;
    const reason = r.acceptanceReason?.trim() || null;
    acceptance.set(`${r.acceptance}|${reason ?? ""}`, { acceptance: r.acceptance, reason });
  }
  if (!scopes.size && !acceptance.size) return null;
  return (
    <p className={s.caveats}>
      {[...scopes.values()].map((x) => (
        <ScopeChip key={`${x.scope}${x.year}`} scope={x.scope} year={x.year} />
      ))}
      {[...acceptance.values()].map((x) => (
        <AcceptanceNote key={`${x.acceptance}${x.reason}`} acceptance={x.acceptance} reason={x.reason} showReason />
      ))}
    </p>
  );
}

function Excerpt({ ex, usedIn, anchored = true }: { ex: SourceExcerpt; usedIn?: ReadonlyMap<string, string[]>; anchored?: boolean }) {
  const focus = useClaimFocus();
  const searches = usedIn ? [...new Set(ex.rows.flatMap((r) => usedIn.get(r.id) ?? []))] : [];
  const back = anchored && focus && focus.anchor === ex.anchor ? focus : null;
  return (
    <li className={s.group}>
      <div id={anchored ? ex.anchor : undefined} data-field="excerpt" tabIndex={anchored ? -1 : undefined} className={s.excerpt}>
        <ExcerptClaims rows={ex.rows} />
        <ExcerptText ex={ex} />
        <ExcerptCaveats rows={ex.rows} />
        {ex.rows.length > 1 || searches.length ? (
          <p className={`${s.usedIn} small`}>
            {ex.rows.length > 1 ? <span>{ex.rows.length} saved rows</span> : null}
            {ex.rows.length > 1 && searches.length ? " · " : null}
            {searches.length ? <span>Used in: {searches.join(", ")}</span> : null}
          </p>
        ) : null}
        {back ? (
          <a href={`#${claimAnchorId(back.claimId)}`} className={`text-button ${s.back}`} data-field="back-to-claim" onClick={(e) => goToHash(e, claimAnchorId(back.claimId))}>
            {backToClaimLabel(back.label)}
          </a>
        ) : null}
      </div>
    </li>
  );
}

/** One collapsed row per document: title · publisher · document date · n excerpts · provenance · Supports: … */
function CollapsedSource({ entry, usedIn, anchored }: { entry: SourceIndexEntry; usedIn?: ReadonlyMap<string, string[]>; anchored: boolean }) {
  const showPublisher = entry.publisher && entry.publisher !== entry.displayTitle && !entry.displayTitle.includes(entry.publisher);
  return (
    <li className={s.sourceRow}>
      <details id={anchored ? entry.anchor : undefined} className={s.sourceDetails} data-field="source-row" data-source={entry.url || undefined}>
        <summary className={s.sourceSummary}>
          <ChevronRight size={ICON} aria-hidden className={s.chevron} />
          <span className={s.summaryText}>
            <span className={s.sourceTitle}>{entry.displayTitle}</span>
            <span className={s.summaryMeta}>
              {showPublisher ? ` · ${entry.publisher}` : ""} · {documentDateWords(entry.publishedAt)} · {excerptCountLabel(entry.excerptCount)} · {provenanceWords(entry.provenance)} · {supportsLabel(entry.supports)}
            </span>
          </span>
        </summary>
        <div className={s.sourceBody}>
          <SourceFacts entry={entry} />
          <ul className={s.groupList}>
            {entry.excerpts.map((ex) => (
              <Excerpt key={ex.anchor} ex={ex} usedIn={usedIn} anchored={anchored} />
            ))}
          </ul>
        </div>
      </details>
    </li>
  );
}

/** One open source group: a heading (title link · domain · dates · n excerpts) over its excerpts. */
function OpenSource({ entry, usedIn, now, heading: Head, anchored }: { entry: SourceIndexEntry; usedIn?: ReadonlyMap<string, string[]>; now?: Date; heading: "h3" | "h4" | "p"; anchored: boolean }) {
  const rows = entry.excerpts.flatMap((x) => x.rows);
  const newest = rows.reduce((best, e) => ((e.retrievedAt || e.source?.retrievedAt || "") > (best.retrievedAt || best.source?.retrievedAt || "") ? e : best), rows[0]);
  return (
    <li id={anchored ? entry.anchor : undefined} className={s.sourceGroup} data-field="source-row" data-source={entry.url || undefined}>
      <Head className={s.sourceHead}>
        <SourceRef e={newest} now={now} withDomain title={entry.title ? entry.displayTitle : null} />
        {entry.excerptCount > 1 ? <span className={s.excerptCount}> · {excerptCountLabel(entry.excerptCount)}</span> : null}
      </Head>
      <ul className={s.groupList}>
        {entry.excerpts.map((ex) => (
          <Excerpt key={ex.anchor} ex={ex} usedIn={usedIn} anchored={anchored} />
        ))}
      </ul>
    </li>
  );
}

/**
 * Evidence as a source index (UB5): each document once (identical URLs grouped), each excerpt once with the claims it
 * supports, its caveats and, on the facility, the searches that use it. Sources whose every row is rejected sit last
 * under "Not used as support (n)"; research notes are listed apart; the original rows stay one click away under
 * "Every evidence row". `collapsedSources` closes each source into one summary row.
 */
export function GroupedEvidence({
  evidence,
  empty = "No evidence saved.",
  usedIn,
  now,
  sourceHeading = "h3",
  collapsedSources,
  frontPageIds,
  index: given,
  anchors = true,
}: {
  evidence: EvidenceView[];
  empty?: string;
  /** Evidence id → names of the saved searches whose match uses it. */
  usedIn?: ReadonlyMap<string, string[]>;
  now?: Date;
  /** Element for each source's title line in the open layout (a heading level that fits where the list sits, or "p"). */
  sourceHeading?: "h3" | "h4" | "p";
  /** Source-index mode: one collapsed row per document (brief, facility). Absent = each source open with its excerpts. */
  collapsedSources?: boolean;
  /** Evidence ids cited on the front page; their sources sort first. */
  frontPageIds?: ReadonlySet<string>;
  /** A source index the page already built from the same evidence (so attributions and the list agree). */
  index?: SourceIndex;
  /**
   * Give sources and excerpts their #src-/#ex- ids (the default). A second list of the same evidence on one page (a
   * match's own evidence on the facility record) passes false, so each anchor exists once.
   */
  anchors?: boolean;
}) {
  if (evidence.length === 0) return <p className="small muted">{empty}</p>;
  const index = given ?? sourceIndex(evidence, { frontPageIds });
  const render = (entry: SourceIndexEntry) =>
    collapsedSources ? <CollapsedSource key={entry.anchor} entry={entry} usedIn={usedIn} anchored={anchors} /> : <OpenSource key={entry.anchor} entry={entry} usedIn={usedIn} now={now} heading={sourceHeading} anchored={anchors} />;
  return (
    <div className={s.grouped}>
      {index.sources.length ? <ul className={s.sourceList}>{index.sources.map(render)}</ul> : null}
      {index.notUsed.length ? (
        <div className={s.notUsed}>
          <p className={s.groupTitle}>
            {NOT_USED_AS_SUPPORT} ({index.notUsed.length})
          </p>
          <ul className={s.sourceList}>{index.notUsed.map(render)}</ul>
        </div>
      ) : null}
      {index.researchNotes.length ? (
        <div className={s.notes} data-field="research-notes">
          <p className={s.groupTitle}>{RESEARCH_NOTES}</p>
          <ul className={s.noteList}>
            {index.researchNotes.map((n) => (
              <li key={n.id}>
                <span>{n.quote?.trim() || n.value?.trim() || n.claim}</span>{" "}
                <span className="small muted">
                  · {PROVENANCE_LABEL[n.provenance] ?? n.provenance} · {fmtDateWithYear(n.retrievedAt || n.observedAt) ?? "date unknown"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <details className={s.allRows}>
        <summary>
          <ChevronRight size={ICON} aria-hidden className={s.chevron} />
          Every evidence row ({evidence.length})
        </summary>
        <EvidenceList evidence={evidence} now={now} />
      </details>
    </div>
  );
}
