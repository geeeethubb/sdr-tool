"use client";
/**
 * Evidence display shared by briefs, saved searches and facility detail. Quotes come from fetched pages or
 * imports: untrusted data, rendered as plain text only (text nodes and title tooltips, never HTML).
 *
 * Dates: every date carries its year. With `dates="kind"` a source chip also says what the date is (page date,
 * "Documented in 2022" for an old record, retrieval, rep confirmation) via vocabulary.evidenceDates.
 * Scope (this site / company-wide / historical / unverified) and acceptance (weak evidence) are labeled in words
 * beside the claim; rejected evidence is never shown as support for a line.
 */
import { Fragment } from "react";
import { ExternalLink } from "lucide-react";
import type { CitedText, EvidenceAcceptance, EvidenceScope, EvidenceStatus } from "@/lib/types";
import type { EvidenceView, SourceView } from "@/lib/api-types";
import { EvidenceBadge, ProvenanceBadge } from "@/components/ui";
import { fmtDateWithYear, scopeLabel } from "@/lib/client/vocabulary";
import { shortClaimDate, sourceDomain, sourceTooltip, type ClaimView } from "./matchFields";
import { citedAcceptance, citedEvidence, citedScope, groupEvidenceBySource, newestRow, sourceDatesText } from "./briefContent";
import s from "./Evidence.module.css";

/**
 * "short": domain · one date with its kind and year (default: "Retrieved Nov 18, 2026", or "Dated Sep 20, 2022" when
 * only the page date is known). "kind": domain · every date with its kind ("Documented in 2022 · Retrieved …").
 */
export type DateStyle = "short" | "kind";

/**
 * Clickable source beside a factual line: domain + date. The default shows the retrieval date (the claim's own
 * evidence date when it has one, else the source's) with its kind and year; `dates="kind"` shows the page date and
 * the retrieval or confirmation date, each with its kind. The exact quote, page title and dates sit in the tooltip.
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
}) {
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
      <ExternalLink size={11} aria-hidden />
      <span className="sr-only">(source, opens in new tab)</span>
    </a>
  );
}

/** "?" for an unverified value: visible mark, announced as text. */
export function UnverifiedMark() {
  return (
    <>
      <span aria-hidden="true"> ?</span>
      <span className="sr-only"> (unverified)</span>
    </>
  );
}

/** What the evidence supports, in words: "This site", "Company-wide", "Historical (2022)", "Unverified". */
export function ScopeChip({ scope, year }: { scope: EvidenceScope; year?: number | null }) {
  return (
    <span className={`${s.scope} ${scope === "unverified" ? s.scopeUnverified : scope === "historical" ? s.scopeHistorical : ""}`} data-scope={scope}>
      {scopeLabel(scope, year)}
    </span>
  );
}

/** Weak evidence is shown but labeled; rejected evidence is kept for audit and labeled as not used. */
export function AcceptanceNote({ acceptance, reason }: { acceptance: EvidenceAcceptance | null | undefined; reason?: string | null }) {
  if (!acceptance || acceptance === "accepted") return null;
  return (
    <span className={`${s.acceptance} ${acceptance === "rejected" ? s.acceptanceRejected : ""}`} data-acceptance={acceptance} title={reason ?? undefined}>
      {acceptance === "weak" ? "Weak evidence" : "Not used as support"}
      {reason ? <span className="sr-only">: {reason}</span> : null}
    </span>
  );
}

/** A factual line with its source beside it; without a source it is marked unverified. */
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
      <span className={s.claimText}>
        {claim.text}
        {!claim.verified ? <UnverifiedMark /> : null}
      </span>
      {scope && claim.verified ? <ScopeChip scope={scope.scope} year={scope.year} /> : null}
      {claim.source ? <ClaimSource source={claim.source} quote={claim.quote} retrievedAt={claim.retrievedAt} dates={dates} now={now} /> : null}
    </div>
  );
}

/**
 * One cited sentence with its status and the sources behind it (domain + date, clickable). Hypotheses carry the
 * unconfirmed badge, so the "?" stays visible once. A verified line also shows its scope; a line supported only by
 * weak evidence says so. Rejected rows never appear as its sources.
 */
export function CitedLine({
  cited,
  strong,
  evidence,
  dates,
  now,
  maxSources = 2,
}: {
  cited: CitedText;
  strong?: boolean;
  evidence?: Map<string, EvidenceView>;
  dates?: DateStyle;
  now?: Date;
  maxSources?: number;
}) {
  if (!cited.text) return null;
  const rows = evidence ? citedEvidence(cited.evidenceIds, evidence, maxSources) : [];
  const scope = evidence && cited.status !== "hypothesis" ? citedScope(cited, evidence) : null;
  const acceptance = evidence ? citedAcceptance(cited, evidence) : null;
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
      {/* nbsp + space: a gap on the same line, and a wrapped source starts flush with the text (no indent). */}
      {rows.map((e) => (
        <Fragment key={e.source!.url}>
          {"  "}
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
      ))}
      {evidence && !rows.length && cited.status !== "hypothesis" ? (
        <>
          {"  "}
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
}: {
  e: Pick<EvidenceView, "source" | "retrievedAt" | "field" | "status" | "observedAt" | "quote">;
  now?: Date;
  withDomain?: boolean;
}) {
  if (!e.source) {
    return (
      <span>
        No source link · {e.status === "rep_confirmed" || e.status === "call_confirmed" ? sourceDatesText(null, { status: e.status, observedAt: e.observedAt, now }) : `Recorded ${fmtDateWithYear(e.observedAt) ?? "date unknown"}`}
      </span>
    );
  }
  const domain = sourceDomain(e.source);
  const title = e.source.title?.trim() || null;
  const label = title || domain;
  const dates = sourceDatesText(e.source, { retrievedAt: e.retrievedAt, field: withDomain ? null : e.field, status: e.status, observedAt: e.observedAt, now });
  const http = /^https?:\/\//i.test(e.source.url);
  const tip = sourceTooltip(e.source, e.quote ?? null, e.retrievedAt);
  return (
    <span className={s.sourceRef}>
      {http ? (
        <a href={e.source.url} target="_blank" rel="noopener noreferrer nofollow" title={tip} className={s.sourceLink}>
          <span className={s.sourceTitle}>{label}</span>
          <ExternalLink size={11} aria-hidden />
          <span className="sr-only">(opens in new tab)</span>
        </a>
      ) : (
        <span className={s.sourceTitle} title={tip}>
          {label}
        </span>
      )}
      {withDomain && title && domain && domain !== title ? <span className={s.sourceDomain}> · {domain}</span> : null}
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
          {e.scope && e.status !== "hypothesis" ? <ScopeChip scope={e.scope} year={e.scope === "historical" ? yearOf(e.source?.publishedAt) : null} /> : null}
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

function yearOf(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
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

/** The claims one excerpt supports: one line per distinct claim (the strongest status wins), with scope and acceptance. */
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
            {r.scope && r.status !== "hypothesis" ? (
              <>
                {" "}
                <ScopeChip scope={r.scope} year={r.scope === "historical" ? yearOf(r.source?.publishedAt) : null} />
              </>
            ) : null}
            {r.acceptance && r.acceptance !== "accepted" ? (
              <>
                {" "}
                <AcceptanceNote acceptance={r.acceptance} reason={r.acceptanceReason} />
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Evidence grouped by source, then by excerpt: each source page appears once (title, domain, its dates with their
 * kind), followed by each distinct excerpt read from it — shown once even when several runs saved it — with the
 * claims it supports (status, scope, weak or not-used labels) and, on the facility, the searches that use it. The
 * original rows stay one click away under "Every evidence row".
 */
export function GroupedEvidence({
  evidence,
  empty = "No evidence saved.",
  usedIn,
  now,
  sourceHeading = "h3",
}: {
  evidence: EvidenceView[];
  empty?: string;
  /** Evidence id → names of the saved searches whose match uses it. */
  usedIn?: ReadonlyMap<string, string[]>;
  now?: Date;
  /** Element for each source's title line (a heading level that fits where the list sits, or "p"). */
  sourceHeading?: "h3" | "h4" | "p";
}) {
  if (evidence.length === 0) return <p className="small muted">{empty}</p>;
  const groups = groupEvidenceBySource(evidence);
  const Head = sourceHeading;
  return (
    <div className={s.grouped}>
      <ul className={s.sourceList}>
        {groups.map((sg) => (
          <li key={sg.key} className={s.sourceGroup} data-source={sg.source?.url ?? undefined}>
            <Head className={s.sourceHead}>
              <SourceRef e={newestRow(sg.rows)} now={now} withDomain />
              {sg.excerpts.length > 1 ? <span className={s.excerptCount}> · {sg.excerpts.length} excerpts</span> : null}
            </Head>
            <ul className={s.groupList}>
              {sg.excerpts.map((g) => {
                const searches = usedIn ? [...new Set(g.rows.flatMap((r) => usedIn.get(r.id) ?? []))] : [];
                return (
                  <li key={g.key} className={s.group}>
                    {g.quote ? <blockquote className={`quote ${s.evidenceQuote}`}>{g.quote}</blockquote> : <p className="small muted">No excerpt saved</p>}
                    <ExcerptClaims rows={g.rows} />
                    {g.rows.length > 1 || searches.length ? (
                      <p className={`${s.usedIn} small`}>
                        {g.rows.length > 1 ? <span>{g.rows.length} saved rows</span> : null}
                        {g.rows.length > 1 && searches.length ? " · " : null}
                        {searches.length ? <span>Used in: {searches.join(", ")}</span> : null}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      <details className={s.allRows}>
        <summary>Every evidence row ({evidence.length})</summary>
        <EvidenceList evidence={evidence} now={now} />
      </details>
    </div>
  );
}
