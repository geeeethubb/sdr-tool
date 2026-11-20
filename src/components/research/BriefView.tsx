"use client";
/**
 * /research/briefs/[id] — one company brief, written for a rep with a phone in hand (docs/audit spec §2).
 *
 * One reading column; DOM order = visual order = keyboard order at every width:
 *   header (name, provenance, run state) → Call prep (site and territory, one sourced fact, the most important
 *   unknown, the best route with its type and origin, one opener, the primary action) → disclosures for everything
 *   else (scripts, other contacts, ownership, work steps, Formic comparisons, similar facilities, evidence grouped
 *   by excerpt, run details).
 * An unresolved site gets the site-verification question, never a packaging question. Weak or unverified evidence
 * is labeled; provenance, evidence scope and readiness stay separate labels (src/lib/client/vocabulary.ts).
 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowDown, ArrowLeft, ChevronRight, CircleHelp, ExternalLink, KeyRound, Lock, LoaderCircle, Mail, MapPin, RotateCcw, ShieldBan } from "lucide-react";
import type {
  BriefView as BriefViewData,
  EvidenceView,
  FacilityCard,
  FacilityDetail as FacilityDetailData,
  ProviderStatus,
  RouteView,
  RunDetail,
  RunView,
} from "@/lib/api-types";
import { FACILITY_TYPE_LABEL, type BriefContent } from "@/lib/types";
import {
  DNC_LABEL,
  FACILITY_REVIEW_LABEL,
  MATCH_KIND_LABEL,
  PROVENANCE_LABEL,
  ROUTE_BASIS_LABEL,
  ROUTE_TYPE_HELP,
  ROUTE_TYPE_LABEL,
  fmtDateWithYear,
  territoryText,
} from "@/lib/client/vocabulary";
import { api, useApi } from "@/lib/client/api";
import { fmtDate, localClock } from "@/lib/client/format";
import { EmptyState, ErrorNotice, EvidenceBadge, Pill, ProvenanceBadge, Spinner } from "@/components/ui";
import { AddToCampaign } from "@/components/campaigns/AddToCampaign";
import { contactLabel, routeLabelToShow } from "@/components/facility/contactModel";
import {
  addBlockedReason,
  clockLabel,
  contactNameLabel,
  fmtDateTimeWithYear,
  reviewState,
  routeBasis,
  routeClock,
  routeDatesText,
  routeReclassifiedText,
  siteRestriction,
} from "@/components/facility/facilityModel";
import { guideHref } from "@/components/workflow/guideNav";
import { isRunActive, searchHref } from "./batchRows";
import { CitedLine, ClaimSource, GroupedEvidence } from "./Evidence";
import {
  callPrepFact,
  callPrepOpener,
  callPrepUnknown,
  isSiteVerified,
  normalizeBriefContent,
  showAskLine,
  showSiteTypeRow,
  sourceCount,
} from "./briefContent";
import { basisLabel, briefStatusLabel, briefTitle, introductionNote, isToInvestigate, placeOf, runStatusLabel } from "./labels";
import { liveResearchState, providerName, setupLine as providerSetupLine } from "./liveResearch";
import { addressEvidence, matchCountsText, sourceDomain, type MatchCounts } from "./matchFields";
import { StatusPill } from "./StateIcon";
import b from "./brief.module.css";

type DerivedSearch = BriefViewData["derivedSearches"][number];

/** Distinct-facility counts once the credibility review has run for this search (null before). */
function derivedCounts(d: DerivedSearch): MatchCounts | null {
  if (d.eligibleCount == null && d.reviewCount == null) return null;
  return { eligible: d.eligibleCount ?? 0, review: d.reviewCount ?? 0, removed: 0 };
}

/** "2 eligible · 2 need review" once counted; the plain result count before that (same rules as Research). */
function derivedCountText(d: DerivedSearch): string | null {
  return matchCountsText(d.status, d.resultCount, null, derivedCounts(d));
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Unknown stays a visible "?" — never a guess. (aria-label on a plain span is not announced; say it as text.) */
function Unknown() {
  return (
    <span className="faint">
      <span aria-hidden="true">?</span>
      <span className="sr-only">unknown</span>
    </span>
  );
}

/** "?" after a value nobody has confirmed: visible, and announced as words. */
function UnverifiedTag() {
  return (
    <>
      <span aria-hidden="true">?</span>
      <span className="sr-only"> (unverified)</span>
    </>
  );
}

/**
 * A collapsed section. The summary carries the full label and a count; the body is a section named by the summary,
 * so its content stays in the markup (links and sources remain reachable) and opens with the summary.
 */
function Disclosure({ id, title, count, children, open }: { id: string; title: string; count?: number | string | null; children: ReactNode; open?: boolean }) {
  return (
    <details className={b.disc} open={open}>
      <summary id={id} className={b.discSummary}>
        <ChevronRight size={18} aria-hidden className={b.chevron} />
        <span>{title}</span>
        {count != null && count !== "" ? <span className={b.discCount}>({count})</span> : null}
      </summary>
      <section aria-labelledby={id} className={b.discBody}>
        {children}
      </section>
    </details>
  );
}

function SitePicker({ candidates, onPick, picking }: { candidates: FacilityCard[]; onPick: (id: string) => void; picking: string | null }) {
  return (
    <section className={b.picker} aria-labelledby="pick-site-h">
      <h2 id="pick-site-h">Pick a site</h2>
      {candidates.length === 0 ? <p className="small muted">No candidate sites saved.</p> : null}
      {candidates.map((c) => {
        const place = placeOf(c.city, c.state);
        return (
          <div key={c.id} className={b.candidate}>
            <div style={{ minWidth: 0 }}>
              <div className="strong">{c.name}</div>
              <div className="small muted">{[c.operatorName, c.addressLine, place].filter(Boolean).join(" · ") || "Address ?"}</div>
              <div className="inline small" style={{ marginTop: 4 }}>
                <span>{FACILITY_TYPE_LABEL[c.facilityType]}</span>
                <span className="muted">· {territoryText(c.territoryStatus, c.territoryZone)}</span>
                <ProvenanceBadge provenance={c.provenance} demo={c.isDemo} />
              </div>
            </div>
            <button type="button" className="btn" onClick={() => onPick(c.id)} disabled={!!picking} aria-label={`Use ${c.name}`}>
              {picking === c.id ? <LoaderCircle size={15} className="spin" aria-hidden /> : <MapPin size={15} aria-hidden />}
              Use this site
            </button>
          </div>
        );
      })}
    </section>
  );
}

/**
 * Best route: number (or the saved summary), its type and origin, the person or role, the route's own label (department,
 * hours, a documented time zone), the clock where the line rings when that is known, and the source. The site's clock
 * is shown apart, as "Site time", when the line may ring elsewhere.
 */
function RouteSummary({
  best,
  evidence,
  detail,
  now,
}: {
  best: BriefContent["whoKnowsTheWork"]["bestRoute"];
  evidence: EvidenceView[];
  detail: FacilityDetailData | null;
  now?: Date;
}) {
  if (!best) return <p className={b.value}>No phone route saved yet. Find a number on the site record.</p>;
  const route: RouteView | undefined = best.routeId ? detail?.routes.find((r) => r.id === best.routeId) : undefined;
  // Until the site record loads (or when it has no such route), the saved summary already names type, number and person.
  if (!route) {
    const type = best.routeType;
    const named = type && best.summary.toLowerCase().startsWith(ROUTE_TYPE_LABEL[type].toLowerCase());
    return (
      <div className={b.route}>
        <p className={b.value}>{best.summary}</p>
        {type && !named ? (
          <p className={b.routeMeta}>
            <span className="strong">{ROUTE_TYPE_LABEL[type]}</span>
          </p>
        ) : null}
        {type === "company_line" || type === "corporate_office" ? <p className={b.routeNote}>{ROUTE_TYPE_HELP[type]}</p> : null}
      </div>
    );
  }
  const type = route.routeType;
  const contact = route.contactId ? detail?.contacts.find((ct) => ct.id === route.contactId) : undefined;
  const nameNote = contact ? contactNameLabel(contact) : null;
  const basis = routeBasis(route);
  const retired = route.status === "retired";
  const reclassified = routeReclassifiedText(route);
  const dates = routeDatesText(route, [...evidence, ...(detail?.evidence ?? [])], now);
  const clock = routeClock(route, detail?.facility.timezone ?? null);
  const label = routeLabelToShow(route);
  const dnc = !!detail?.facility.dnc;
  const http = route.sourceUrl && /^https?:\/\//i.test(route.sourceUrl) ? route.sourceUrl : null;
  return (
    <div className={b.route}>
      {route.phone ? (
        <p className={b.routePhone} style={retired ? { textDecoration: "line-through" } : undefined}>
          {route.phone.display}
          {route.phone.extension ? <span className="small"> ext. {route.phone.extension}</span> : null}
        </p>
      ) : (
        <p className={b.value}>{best.summary}</p>
      )}
      <p className={b.routeMeta}>
        <span className="strong">{ROUTE_TYPE_LABEL[type]}</span>
        <span>{ROUTE_BASIS_LABEL[basis]}</span>
        {contact ? (
          <span>
            {contactLabel(contact)}
            {nameNote ? ` (${nameNote.toLowerCase()})` : ""}
          </span>
        ) : null}
        {clock?.scope === "route" ? (
          <span className="tnum" data-field="local-time">
            {clockLabel(clock)} {localClock(clock.timeZone)}
          </span>
        ) : null}
        {retired ? <span>Retired{route.retiredReason ? ` · ${route.retiredReason.replace(/_/g, " ")}` : ""}</span> : null}
        {/* Do not contact is stated with its reason in the row below; a bare "Not callable" only for other causes. */}
        {!route.callable && !retired && !dnc ? <span>Not callable</span> : null}
      </p>
      {label ? (
        <p className={b.routeNote} data-field="route-label">
          {label}
        </p>
      ) : null}
      {reclassified ? <p className={b.routeNote}>{reclassified}</p> : null}
      {type === "company_line" || type === "corporate_office" ? <p className={b.routeNote}>{ROUTE_TYPE_HELP[type]}</p> : null}
      {http ? (
        <a href={http} target="_blank" rel="noopener noreferrer nofollow" className={b.routeSource} title={http}>
          {sourceDomain({ url: http, domain: null, title: null })}
          {dates ? <span className="tnum"> · {dates}</span> : null}
          <ExternalLink size={11} aria-hidden />
          <span className="sr-only">(source, opens in new tab)</span>
        </a>
      ) : dates ? (
        <p className={`${b.routeNote} tnum`}>{dates}</p>
      ) : null}
      {clock?.scope === "site" ? (
        <p className={`${b.routeNote} tnum`} data-field="site-time">
          {clockLabel(clock)} {localClock(clock.timeZone)}
        </p>
      ) : null}
    </div>
  );
}

export function BriefView({ id }: { id: string }) {
  const path = `/api/briefs/${encodeURIComponent(id)}`;
  const [poll, setPoll] = useState(false);
  const q = useApi<BriefViewData>(path, { refreshMs: poll ? 2000 : undefined });
  const brief = q.data;
  const providers = useApi<ProviderStatus>("/api/settings/providers");
  const facilityId = brief?.content?.site?.facilityId ?? brief?.facilityId ?? null;
  const fac = useApi<FacilityDetailData>(facilityId ? `/api/facilities/${encodeURIComponent(facilityId)}` : null);

  const [picking, setPicking] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Keep refreshing while the brief's run is still working (e.g. the batch is running).
  const runActive = !!brief?.run && isRunActive(brief.run);
  useEffect(() => setPoll(runActive), [runActive]);

  const pick = async (facility: string) => {
    setPicking(facility);
    setActionError(null);
    try {
      const next = await api<BriefViewData>(`${path}/select-site`, { method: "POST", json: { facilityId: facility } });
      q.mutate(next);
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setPicking(null);
    }
  };

  const retryRun = async (run: RunView) => {
    setRetrying(true);
    setActionError(null);
    try {
      await api<RunView>(`/api/runs/${encodeURIComponent(run.id)}/retry`, { method: "POST" });
      setPoll(true);
      await q.reload();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setRetrying(false);
    }
  };

  if (!brief) {
    return (
      <main className="app-main">
        <Link href="/research" className={b.back}>
          <ArrowLeft size={15} aria-hidden />
          Research
        </Link>
        {q.error ? (
          q.error.status === 404 ? (
            <EmptyState action={<Link href="/research">Back to Research</Link>}>Brief not found.</EmptyState>
          ) : (
            <ErrorNotice error={q.error} onRetry={() => void q.reload()} />
          )
        ) : (
          <Spinner label="Loading brief" />
        )}
      </main>
    );
  }

  // Until the provider status loads, assume live research is ready (no false Setup needed flash).
  const searchConfigured = providers.data ? !liveResearchState(providers.data).setupNeeded : true;
  const setupLine = providerSetupLine(providers.data);
  return (
    <BriefBody
      brief={brief}
      facility={fac.data}
      searchConfigured={searchConfigured}
      setupLine={setupLine}
      picking={picking}
      onPick={(fid) => void pick(fid)}
      retrying={retrying}
      onRetryRun={(r) => void retryRun(r)}
      onAdded={() => void fac.reload()}
      actionError={actionError}
    />
  );
}

export interface BriefBodyProps {
  brief: BriefViewData;
  /** Facility detail for the brief's site (phone of the best route, contacts, review state, campaigns); null while loading or absent. */
  facility: FacilityDetailData | null;
  /** Live research can run now (key set, no outstanding setup error). */
  searchConfigured: boolean;
  /** "Live research: Setup needed — …" when it can't (links to Settings). */
  setupLine: string | null;
  picking: string | null;
  onPick: (facilityId: string) => void;
  retrying: boolean;
  onRetryRun: (run: RunView) => void;
  onAdded: () => void;
  actionError: string | null;
  /** Clock for date wording ("Documented in 2022"); tests pin it. Defaults to now. */
  now?: Date;
}

/** Presentational brief (no data fetching), rendered by BriefView once the brief has loaded. */
export function BriefBody({
  brief,
  facility,
  searchConfigured,
  setupLine,
  picking,
  onPick,
  retrying,
  onRetryRun,
  onAdded,
  actionError,
  now,
}: BriefBodyProps) {
  const c = normalizeBriefContent(brief.content);
  const evidence = brief.evidence ?? [];
  const derivedSearches = brief.derivedSearches ?? [];
  const facilityId = c.site.facilityId ?? brief.facilityId ?? null;
  const run = brief.run;
  const runNeedsAttention = run && ["pending", "failed", "blocked", "queued", "running"].includes(run.status);
  const talk = c.talkTrack;
  const showQuestion = showAskLine(talk);
  const formicCount = c.formic.internalCustomers.length + c.formic.publicDeployments.length + c.formic.possibleIntroductions.length;
  const campaigns = facility?.campaigns ?? [];
  const byId = new Map(evidence.map((e) => [e.id, e] as const));
  const addrEv = addressEvidence(c.site.address, evidence);

  // Call prep (pure picks, see briefContent.ts).
  const review = facility ? reviewState(facility) : null;
  const siteVerified = isSiteVerified(c, review?.status);
  const fact = callPrepFact(c, byId);
  const unknown = callPrepUnknown(c);
  const bestType = c.whoKnowsTheWork.bestRoute?.routeType ?? null;
  // Do not contact and Formic-customer status come from the site record, in the same words as the facility page.
  const restriction = siteRestriction(facility);
  const dnc = !!restriction?.dnc;
  // A do-not-contact site gets no opener: there is no call to make.
  const opener = dnc ? null : callPrepOpener(c, { siteVerified, routeType: bestType });
  const territoryStatus = brief.territoryStatus ?? facility?.facility.territoryStatus ?? "unverified";
  const zone = facility?.facility.territory?.zone ?? facility?.facility.territoryZone ?? null;
  const outside = territoryStatus !== "inside";
  // The paired local search: the first with results (or still filling); a failed or empty one stays a plain link.
  // Once the credibility review has counted a search, "has results" means eligible or held-for-review facilities
  // (removed rows do not count); before that, the raw result count.
  const hasResults = (s: DerivedSearch) => {
    const counts = derivedCounts(s);
    return (counts ? counts.eligible + counts.review : s.resultCount) > 0 || ["pending", "partial", "queued", "running"].includes(s.status);
  };
  const primarySearch = derivedSearches.find(hasResults) ?? derivedSearches[0] ?? null;
  const matchesPrimary = outside && !!primarySearch && hasResults(primarySearch);
  const facilityHref = facilityId ? `/facilities/${encodeURIComponent(facilityId)}?from=brief:${encodeURIComponent(brief.id)}` : null;
  const typeInFact = fact?.from === "site" && !showSiteTypeRow(c.site, facility?.facility.facilityTypeStatus);
  // Add to campaign leads only for a verified site in the territory that can be called; for a reference elsewhere it
  // stays a deliberate choice, and a do-not-contact or customer site never makes it the primary action.
  const addPrimary = !outside && siteVerified && brief.status !== "needs_site_selection" && !restriction;
  // Same restriction and wording as the site record: a site held for review (or linked to another record) cannot be added.
  const addBlocked = review ? addBlockedReason(review, { where: "brief" }) : null;
  const contactsById = new Map((facility?.contacts ?? []).map((ct) => [ct.id, ct] as const));
  const shownContacts = c.whoKnowsTheWork.contacts.filter((ct) => contactsById.get(ct.contactId)?.nameStatus !== "rejected");
  const sources = sourceCount(evidence);

  return (
    <main className="app-main">
      <div className={b.page}>
        <Link href="/research" className={b.back}>
          <ArrowLeft size={15} aria-hidden />
          Research
        </Link>

        <header className={b.head}>
          <h1>{briefTitle(brief)}</h1>
          {c.headline ? <p className={b.headline}>{c.headline}</p> : null}
          <div className={b.metaRow}>
            <ProvenanceBadge provenance={brief.provenance} />
            {brief.asOf ? <span className="tnum">Researched {fmtDateWithYear(brief.asOf)}</span> : null}
            {/* "Ready" and "Saved only" repeat the provenance badge; only states the rep must act on get a pill. */}
            {brief.status === "needs_site_selection" || brief.status === "draft" ? <StatusPill status={briefStatusLabel(brief.status)} /> : null}
            {run?.status === "pending" && setupLine ? (
              <Link href="/settings" className={`pill pill-warn ${b.setupPill}`} title={run.statusReason ?? undefined}>
                <KeyRound size={13} aria-hidden />
                {setupLine}
              </Link>
            ) : run && runNeedsAttention ? (
              <StatusPill status={runStatusLabel(run.status, searchConfigured)} title={run.statusReason ?? undefined} />
            ) : null}
            {run?.status === "failed" && run.canRetry ? (
              <button type="button" className="btn btn-sm" onClick={() => onRetryRun(run)} disabled={retrying}>
                {retrying ? <LoaderCircle size={14} className="spin" aria-hidden /> : <RotateCcw size={14} aria-hidden />}
                Retry
              </button>
            ) : null}
            <span className={b.headLinks}>
              <a href="#prep-route" className={b.jump}>
                <ArrowDown size={14} aria-hidden />
                Jump to route and opener
              </a>
              <Link href={guideHref("read-a-brief", `/research/briefs/${brief.id}`)}>How to read this brief</Link>
            </span>
          </div>
        </header>

        {actionError ? <ErrorNotice error={actionError} /> : null}

        {brief.status === "needs_site_selection" ? <SitePicker candidates={brief.candidates ?? []} onPick={onPick} picking={picking} /> : null}

        <section id="call-prep" className={b.prep} aria-labelledby="call-prep-h">
          <h2 id="call-prep-h" className={b.prepTitle}>
            Call prep
          </h2>

          <div className={b.row} data-prep="site">
            <h3 id="prep-site" className={b.rowLabel}>
              Site
            </h3>
            <div className={b.rowValue}>
              <p className={b.siteName}>
                {facilityHref ? (
                  <Link href={facilityHref}>{brief.facilityName ?? "Open the site record"}</Link>
                ) : (
                  <span>
                    No site record yet <UnverifiedTag />
                  </span>
                )}
              </p>
              <p className={b.value}>
                {c.site.address ? (
                  <span className={b.claim}>
                    <span>{c.site.address}</span>
                    {addrEv?.source ? (
                      <ClaimSource source={addrEv.source} quote={addrEv.quote} retrievedAt={addrEv.retrievedAt} dates="kind" field="address" status={addrEv.status} observedAt={addrEv.observedAt} now={now} />
                    ) : (
                      <span className="small muted">no source saved for the address</span>
                    )}
                  </span>
                ) : (
                  <span className="muted">
                    Street address not found <UnverifiedTag />
                  </span>
                )}
              </p>
              <p className={b.siteMeta}>
                <span className={b.terr} data-territory={territoryStatus}>
                  {territoryText(territoryStatus, zone)}
                </span>
                {outside && derivedSearches.length ? <span>Reference company</span> : null}
                {!typeInFact ? <span>{FACILITY_TYPE_LABEL[c.site.facilityType]}</span> : null}
                {!siteVerified ? <span className={b.siteFlag}>Site unverified</span> : null}
              </p>
              {review && review.status !== "eligible" ? (
                <p className={b.reviewNote}>
                  <AlertTriangle size={15} aria-hidden />
                  <span>
                    <span className="strong">{FACILITY_REVIEW_LABEL[review.status]}</span>
                    {review.reasons[0] ? ` · ${review.reasons[0].text}` : ""}
                    {facilityHref ? (
                      <>
                        {" "}
                        <Link href={facilityHref}>Review on the site record</Link>
                      </>
                    ) : null}
                  </span>
                </p>
              ) : null}
            </div>
          </div>

          <div className={b.row} data-prep="fact">
            <h3 id="prep-fact" className={b.rowLabel}>
              What we know
            </h3>
            <div className={b.rowValue}>
              {fact ? <CitedLine cited={fact.cited} evidence={byId} dates="kind" now={now} maxSources={1} /> : <p className={`${b.value} muted`}>No sourced fact about this site yet.</p>}
            </div>
          </div>

          <div className={b.row} data-prep="unknown">
            <h3 id="prep-unknown" className={b.rowLabel}>
              Confirm on the call
            </h3>
            <div className={b.rowValue}>
              {unknown ? (
                <p className={b.unknown}>
                  <CircleHelp size={17} aria-hidden />
                  <span>{unknown}</span>
                </p>
              ) : (
                <p className={`${b.value} muted`}>
                  No open question saved <Unknown />
                </p>
              )}
            </div>
          </div>

          <div className={b.row} data-prep="route">
            <h3 id="prep-route" className={b.rowLabel}>
              Contact route
            </h3>
            <div className={b.rowValue}>
              {restriction?.dnc ? (
                <p className={b.reviewNote} data-field="dnc">
                  <ShieldBan size={15} aria-hidden />
                  <span className="strong">{restriction.dnc}</span>
                </p>
              ) : null}
              {restriction?.customer ? (
                <p className={b.reviewNote} data-field="crm">
                  <AlertTriangle size={15} aria-hidden />
                  <span>{restriction.customer}</span>
                </p>
              ) : null}
              <RouteSummary best={c.whoKnowsTheWork.bestRoute} evidence={evidence} detail={facility} now={now} />
            </div>
          </div>

          <div className={b.row} data-prep="say" id="say-this">
            <h3 id="prep-say" className={b.rowLabel}>
              {dnc ? DNC_LABEL : (opener?.label ?? (siteVerified ? "Say this" : "Verify first"))}
            </h3>
            <div className={b.rowValue}>
              {dnc ? (
                <p className={b.value}>No call: this account is marked do not contact and is suppressed in every campaign.</p>
              ) : opener ? (
                <p className={b.script}>{opener.text}</p>
              ) : (
                <p className={`${b.value} muted`}>No opener saved yet.</p>
              )}
              {!siteVerified && !dnc ? <p className={b.routeNote}>The site is not verified: confirm who operates it and what work happens there before asking about the line.</p> : null}
            </div>
          </div>

          <div className={b.actions}>
            {matchesPrimary ? (
              <Link href={searchHref(primarySearch!.id)} className="btn btn-primary" data-action="view-matches">
                View East Bay matches
              </Link>
            ) : null}
            {/* An unresolved site: verification is the next step (primary unless local matches lead). */}
            {!siteVerified && facilityHref ? (
              <Link href={facilityHref} className={matchesPrimary ? "btn" : "btn btn-primary"} data-action="verify-site">
                Verify the site
              </Link>
            ) : null}
            {facilityId ? <AddToCampaign facilityIds={[facilityId]} onAdded={onAdded} variant={addPrimary ? "primary" : "secondary"} blockedReason={addBlocked} /> : null}
            {!matchesPrimary && primarySearch ? (
              <Link href={searchHref(primarySearch.id)} className="btn" data-action="view-matches">
                View East Bay matches
              </Link>
            ) : null}
            {campaigns.length ? (
              <span className="small muted">
                In{" "}
                {campaigns.map((cp, i) => (
                  <span key={cp.id}>
                    {i ? ", " : ""}
                    <Link href={`/campaigns/${encodeURIComponent(cp.id)}`}>{cp.name}</Link>
                  </span>
                ))}
              </span>
            ) : null}
          </div>
        </section>

        <div className={b.discs}>
          {/* The other scripts: whatever the call-prep opener did not already show (each script reads once per page). */}
          <Disclosure id="sec-say" title="Scripts">
            {!siteVerified ? <p className={b.note}>Use these once the site and its operator are confirmed.</p> : null}
            {talk.switchboardOpener && opener?.kind !== "switchboard" ? (
              <>
                <p className={b.scriptLabel}>Switchboard</p>
                <p className={b.scriptQuiet}>{talk.switchboardOpener}</p>
              </>
            ) : null}
            {talk.operatorOpener && opener?.kind !== "operator" ? (
              <>
                <p className={b.scriptLabel}>Operator</p>
                <p className={b.scriptQuiet}>{talk.operatorOpener}</p>
              </>
            ) : null}
            {!talk.switchboardOpener && !talk.operatorOpener ? <p className="small muted">No opener saved yet.</p> : null}
            {talk.followUps.length ? (
              <>
                <p className={b.scriptLabel}>Follow-ups</p>
                <ul className={b.scriptList}>
                  {talk.followUps.slice(0, 2).map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {showQuestion && opener?.kind !== "question" ? (
              <>
                <p className={b.scriptLabel}>Ask</p>
                <p className={b.scriptQuiet}>{talk.question}</p>
              </>
            ) : null}
            {talk.voicemail ? (
              <>
                <p className={b.scriptLabel}>Voicemail</p>
                <p className={b.scriptQuiet}>{talk.voicemail}</p>
              </>
            ) : null}
            {c.nextStep && opener?.kind !== "next_step" ? (
              <>
                <p className={b.scriptLabel}>Next step</p>
                <p className={b.prose}>{c.nextStep}</p>
              </>
            ) : null}
          </Disclosure>

          <Disclosure id="sec-who" title="Other contacts and roles" count={c.whoKnowsTheWork.targetRoles.length + shownContacts.length}>
            {c.whoKnowsTheWork.targetRoles.length ? (
              <>
                <h3 className={b.subhead}>Roles to ask for</h3>
                <ul className={b.plainList}>
                  {c.whoKnowsTheWork.targetRoles.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="small muted">
                Target role <Unknown />
              </p>
            )}
            {shownContacts.length ? (
              <>
                <h3 className={b.subhead}>People named in sources</h3>
                <ul className={b.contactList}>
                  {shownContacts.map((ct) => {
                    const live = contactsById.get(ct.contactId);
                    const note = live ? contactNameLabel(live) : null;
                    return (
                      <li key={ct.contactId} className={b.contactItem} data-name-status={live?.nameStatus ?? undefined}>
                        <span className="strong">{ct.label}</span> <EvidenceBadge status={ct.status} />
                        {note ? <span className={b.nameNote}>{note}</span> : null}
                        {live?.nameStatus === "needs_review" && live.suggestedName ? <span className="small muted"> Suggested: {live.suggestedName}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
            {c.whoKnowsTheWork.emailFallback ? (
              <p className="small inline" style={{ marginTop: 8 }}>
                <Mail size={14} aria-hidden />
                <span className="muted">Email fallback</span>
                <span>{c.whoKnowsTheWork.emailFallback}</span>
              </p>
            ) : null}
          </Disclosure>

          <Disclosure id="sec-companies" title="Ownership: brand, operator, parent">
            <dl className={b.kv}>
              <dt>Brand</dt>
              <dd>{c.companies.brand.name ?? <Unknown />}</dd>
              <dt>Operator</dt>
              <dd data-field="operator">
                {c.companies.operator.name ? (
                  siteVerified ? (
                    c.companies.operator.name
                  ) : (
                    // The site is unconfirmed: the operator is the company researched, not a verified operator of this site.
                    <>
                      {c.companies.operator.name} <UnverifiedTag />
                      <span className="small muted"> · company researched; operator of this site unconfirmed</span>
                    </>
                  )
                ) : (
                  <Unknown />
                )}
              </dd>
              <dt>Parent</dt>
              <dd>{c.companies.parent.name ?? <Unknown />}</dd>
            </dl>
            {c.companies.relationshipNotes.length ? (
              <div style={{ marginTop: 12 }}>
                {c.companies.relationshipNotes.map((n, i) => (
                  <CitedLine key={i} cited={n} evidence={byId} dates="kind" now={now} />
                ))}
              </div>
            ) : null}
          </Disclosure>

          <Disclosure id="sec-discuss" title="Work steps and open questions" count={c.worthDiscussing.workSteps.length + c.worthDiscussing.openQuestions.length}>
            {c.worthDiscussing.tags.length ? (
              <ul className={b.tagList} aria-label="Product, pack format and work step tags">
                {c.worthDiscussing.tags.map((t) => {
                  const unconfirmed = t.status === "hypothesis";
                  return (
                    <li key={`${t.kind}:${t.value}`} className={`${b.tag} ${unconfirmed ? b.tagUnconfirmed : ""}`}>
                      <span className={b.tagKind}>{t.kind.replace(/_/g, " ")}</span>
                      {t.value}
                      {unconfirmed ? <UnverifiedTag /> : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {c.worthDiscussing.workSteps.length ? (
              <>
                <h3 className={b.subhead}>Work steps</h3>
                {c.worthDiscussing.workSteps.map((w, i) => (
                  <CitedLine key={i} cited={w} evidence={byId} dates="kind" now={now} />
                ))}
              </>
            ) : null}
            {c.worthDiscussing.openQuestions.length ? (
              <>
                <h3 className={b.subhead}>Open questions</h3>
                <ul className={b.plainList}>
                  {c.worthDiscussing.openQuestions.map((oq, i) => (
                    <li key={i}>{/\?\s*$/.test(oq) ? oq : `${oq} ?`}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {!c.worthDiscussing.tags.length && !c.worthDiscussing.workSteps.length && !c.worthDiscussing.openQuestions.length ? (
              <p className="small muted">Nothing confirmed yet.</p>
            ) : null}
          </Disclosure>

          <Disclosure id="sec-formic" title="Formic comparisons" count={formicCount}>
            {formicCount === 0 ? <p className="small muted">No comparable Formic reference yet.</p> : null}
            {c.formic.internalCustomers.map((r) => (
              <div key={r.referenceId} className={b.refItem}>
                <div className={b.refTitle}>
                  {r.title}
                  <Pill tone="warn" icon={Lock}>
                    Rep use only
                  </Pill>
                </div>
                {r.note ? <p className="small muted">{r.note}</p> : null}
              </div>
            ))}
            {c.formic.publicDeployments.map((r) => (
              <div key={r.referenceId} className={b.refItem}>
                <div className={b.refTitle}>
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="inline" style={{ gap: 4 }}>
                      {r.title}
                      <ExternalLink size={12} aria-hidden />
                      <span className="sr-only">(opens in new tab)</span>
                    </a>
                  ) : (
                    r.title
                  )}
                  <Pill tone="outline">Public deployment</Pill>
                </div>
                <dl className={b.kv} style={{ marginTop: 4 }}>
                  {r.task ? (
                    <>
                      <dt>Task</dt>
                      <dd>{r.task}</dd>
                    </>
                  ) : null}
                  {r.limits ? (
                    <>
                      <dt>Limits</dt>
                      <dd>{r.limits}</dd>
                    </>
                  ) : null}
                </dl>
              </div>
            ))}
            {c.formic.possibleIntroductions.map((r) => {
              // Briefs store the basis label ("To investigate"), older ones may hold the key: accept both.
              const toInvestigate = isToInvestigate(r.basis);
              return (
                <div key={r.referenceId} className={b.refItem}>
                  <div className={b.refTitle}>
                    {r.title}
                    {toInvestigate ? (
                      <Pill tone="warn" icon={CircleHelp}>
                        To investigate
                      </Pill>
                    ) : (
                      <Pill tone="info">Possible introduction · {basisLabel(r.basis)}</Pill>
                    )}
                  </div>
                  {r.note ? <p className="small muted">{introductionNote(r.note, toInvestigate)}</p> : null}
                </div>
              );
            })}
          </Disclosure>

          <Disclosure id="sec-matches" title="Similar facilities" count={c.peers.length + derivedSearches.length}>
            {derivedSearches.length ? (
              <>
                <h3 className={b.subhead}>Saved searches from this brief</h3>
                <ul className={b.linkRows}>
                  {derivedSearches.map((d) => (
                    <li key={d.id} className={b.linkRow}>
                      <Link href={searchHref(d.id)}>{d.name}</Link>
                      {derivedCountText(d) ? <span className="small tnum strong">{derivedCountText(d)}</span> : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {c.peers.length ? (
              <>
                <h3 className={b.subhead}>Peers named in the brief</h3>
                <ul className={b.linkRows}>
                  {c.peers.map((p) => (
                    <li key={p.facilityId} className={b.linkRow}>
                      <span style={{ minWidth: 0 }}>
                        <Link href={`/facilities/${encodeURIComponent(p.facilityId)}?from=brief:${encodeURIComponent(brief.id)}`}>{p.name}</Link>
                        <span className="small muted"> — {p.reason}</span>
                      </span>
                      <span className={b.kind}>{MATCH_KIND_LABEL[p.kind]}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {!derivedSearches.length && !c.peers.length ? <p className="small muted">No similar facilities saved yet.</p> : null}
          </Disclosure>

          <Disclosure id="sec-evidence" title="Evidence" count={evidence.length ? `${sources} ${sources === 1 ? "source" : "sources"}` : 0}>
            <GroupedEvidence evidence={evidence} empty="No sources saved for this brief." now={now} />
          </Disclosure>

          {run ? <RunInfo run={run} searchConfigured={searchConfigured} /> : null}
        </div>
      </div>
    </main>
  );
}

/** Run details (mode, provider, queries); attempts load only when the section is opened. */
function RunInfo({ run, searchConfigured }: { run: RunView; searchConfigured: boolean }) {
  const [open, setOpen] = useState(false);
  const runDetail = useApi<RunDetail>(open ? `/api/runs/${encodeURIComponent(run.id)}` : null);
  return (
    <details className={b.disc} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary id="sec-run" className={b.discSummary}>
        <ChevronRight size={18} aria-hidden className={b.chevron} />
        <span>Run details</span>
        <StatusPill status={runStatusLabel(run.status, searchConfigured)} />
      </summary>
      <section aria-labelledby="sec-run" className={b.discBody}>
        <dl className={b.kv}>
          <dt>Research mode</dt>
          <dd>{run.mode ? PROVENANCE_LABEL[run.mode] : "Not started"}</dd>
          <dt>Provider</dt>
          <dd>{providerName(run.provider)}</dd>
          <dt>Attempts</dt>
          <dd className="tnum">{run.attemptCount}</dd>
          {run.statusReason ? (
            <>
              <dt>Status</dt>
              <dd>{run.statusReason}</dd>
            </>
          ) : null}
          {run.finishedAt ? (
            <>
              <dt>Finished</dt>
              <dd>{fmtDateTimeWithYear(run.finishedAt)}</dd>
            </>
          ) : null}
        </dl>
        {run.queries.length ? (
          <>
            <h3 className={b.subhead}>Queries</h3>
            <ul className={b.plainList}>
              {run.queries.map((qq, i) => (
                <li key={i} className="mono small">
                  {qq}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {open && runDetail.loading && !runDetail.data ? <Spinner label="Loading attempts" /> : null}
        {runDetail.data?.attempts.length ? (
          <>
            <h3 className={b.subhead}>Attempts</h3>
            <ul className={b.plainList}>
              {runDetail.data.attempts.map((a) => (
                <li key={a.attemptNo} className="small">
                  #{a.attemptNo} · {runStatusLabel(a.status, searchConfigured).label} · {fmtDate(a.startedAt)}
                  {a.error ? <span className="muted"> — {a.error}</span> : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    </details>
  );
}
