"use client";
/**
 * /facilities/[id] — one site, in the order a rep acts on it (docs/audit spec §2, Facility detail; pilot pass
 * docs/pilot/IMPLEMENTATION_PLAN.md UB7). DOM order = visual order = keyboard order at every width:
 *   Back ("Back to <search or brief>" when the rep came from one) → header (name; place and territory; the one
 *   supported fact with its attribution and caveat; only consequential status: Do not contact, review, customer) →
 *   review banner ("Verify facility identity" with the missing evidence and the question first, for an identity hold)
 *   → Call prep (the shared CallPrepBlock: number, routing instruction, opener callout; then the Site line and Add to
 *   campaign — or why it cannot be added) → why it's on your list (the fit is not repeated) → contacts & routes (route
 *   details folded) → follow-ups, history → disclosures (territory basis, ownership, tags, CRM record, Formic
 *   references, briefs, Apollo, do not contact, the evidence source index).
 * Call prep comes from FacilityDetail.callPrep (the same strings as Calls); without it the page keeps the previous
 * rows (site, route, next action, match reason). No numeric lead score is shown anywhere.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowDown, ArrowLeft, ChevronRight, MapPin, PhoneOff, ShieldBan } from "lucide-react";
import type { FacilityDetail as FacilityDetailData } from "@/lib/api-types";
import {
  CRM_LABEL,
  DNC_LABEL,
  FACILITY_REVIEW_LABEL,
  JUMP_TO_NUMBER,
  LEAD_LABEL,
  NEEDS_NUMBER_LABEL,
  NO_ELIGIBLE_MATCH_YET,
  PHONE_KIND_LABEL,
  RESULT_REVIEW_LABEL,
  ROUTE_BASIS_LABEL,
  ROUTE_TYPE_HELP,
  ROUTE_TYPE_LABEL,
  TERRITORY_METHOD_LABEL,
  fmtDateWithYear,
  identityLine,
  territoryText,
} from "@/lib/client/vocabulary";
import { sourceIndex } from "@/lib/client/sources";
import { useApi } from "@/lib/client/api";
import { localClock, operatorIfDistinct } from "@/lib/client/format";
import { EmptyState, ErrorNotice, EvidenceBadge, ProvenanceBadge, Spinner, Uncertain } from "@/components/ui";
import { ICON, ICON_LG } from "@/components/ui/icons";
import { useHashTarget } from "@/components/ui/hashTarget";
import { AddToCampaign } from "@/components/campaigns/AddToCampaign";
import { ClaimAttribution, ClaimSource, GroupedEvidence, ScopeChip, SourceIndexProvider } from "@/components/research/Evidence";
import { briefStatusLabel, briefTitle, placeOf } from "@/components/research/labels";
import { StatusPill } from "@/components/research/StateIcon";
import { briefHref, searchHref } from "@/components/research/batchRows";
import { addressEvidence } from "@/components/research/matchFields";
import { sourceCount } from "@/components/research/briefContent";
import { CallPrepBlock } from "./CallPrepBlock";
import { ContactsRoutes } from "./ContactsRoutes";
import { EnrichPanel } from "./EnrichPanel";
import { CrmBlock, DncControl, FollowUps, FormicRefs, HistoryTimeline, MatchReasons } from "./FacilityParts";
import { NotConfirmedLine } from "./NotConfirmedLine";
import { ReviewBanner } from "./ReviewBanner";
import { dncOrgId, routeLabelToShow } from "./contactModel";
import {
  addBlockedReason,
  allEvidence,
  backHref,
  backLabel,
  bannerAsksIdentity,
  bestRouteOf,
  clockLabel,
  evidenceUsage,
  facilityNextAction,
  facilityTypeText,
  fromSearchId,
  noEligibleMatch,
  orderMatchReasons,
  pickerSuggestedName,
  primaryMatchLine,
  reviewState,
  routeBasis,
  routeClock,
  routeDatesText,
  splitFacilityTags,
} from "./facilityModel";
import f from "./facility.module.css";

/** Claim numbers for the attributions on this page (claimAnchorId). */
const CLAIM = { fit: 1, address: 2 } as const;

function BackButton({ label, fallback }: { label: string; fallback: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={f.back}
      onClick={() => {
        if (typeof window !== "undefined" && window.history.length > 1) router.back();
        else router.push(fallback);
      }}
    >
      <ArrowLeft size={ICON} aria-hidden />
      {label}
    </button>
  );
}

/** The route's source page (when it has a web address) with its dates in words. */
function RouteSource({ href, dates }: { href: string | null; dates: string }) {
  const http = href && /^https?:\/\//i.test(href) ? href : null;
  if (!http) return <p className={`${f.hint} tnum`}>{dates}</p>;
  let domain = http;
  try {
    domain = new URL(http).hostname.replace(/^www\./, "");
  } catch {
    /* keep the raw address */
  }
  return (
    <p className={`${f.hint} tnum`}>
      <a href={http} target="_blank" rel="noopener noreferrer nofollow" className={f.inlineLink} title={http}>
        {domain} · {dates}
        <span className="sr-only"> (source, opens in new tab)</span>
      </a>
    </p>
  );
}

/** A flat disclosure: the summary carries the full label (and a count); its body is a section named by it. */
function Disc({ id, title, count, open, children }: { id: string; title: string; count?: number | string | null; open?: boolean; children: ReactNode }) {
  return (
    <details className={f.disc} open={open}>
      <summary id={id} className={f.discSummary}>
        <ChevronRight size={ICON_LG} aria-hidden className={f.chevron} />
        <span>{title}</span>
        {count != null && count !== "" ? <span className={f.discCount}>({count})</span> : null}
      </summary>
      <section aria-labelledby={id} className={f.discBody}>
        {children}
      </section>
    </details>
  );
}

export function FacilityDetail({ id }: { id: string }) {
  const params = useSearchParams();
  const from = params?.get("from") ?? null;
  // The search the rep came from picks the fit and the question (GET /api/facilities/<id>?searchId=<id>).
  const searchId = fromSearchId(from);
  const q = useApi<FacilityDetailData>(`/api/facilities/${encodeURIComponent(id)}${searchId ? `?searchId=${encodeURIComponent(searchId)}` : ""}`);
  const d = q.data;

  if (!d) {
    return (
      <main className="app-main">
        <BackButton label="Back" fallback={backHref(from)} />
        {q.error ? (
          q.error.status === 404 ? (
            <EmptyState action={<Link href="/research">Back to Research</Link>}>Facility not found.</EmptyState>
          ) : (
            <ErrorNotice error={q.error} onRetry={() => void q.reload()} />
          )
        ) : (
          <Spinner label="Loading facility" />
        )}
      </main>
    );
  }

  return (
    <FacilityBody
      detail={d}
      from={from}
      back={<BackButton label={backLabel(d, from)} fallback={backHref(from)} />}
      onReload={() => void q.reload()}
      onReplace={(next) => q.mutate(next)}
    />
  );
}

export interface FacilityBodyProps {
  detail: FacilityDetailData;
  /** `?from=search:<id>` / `brief:<id>`: which match context leads. */
  from?: string | null;
  /** The Back control (uses the router; omitted in static renders). */
  back?: ReactNode;
  onReload: () => void;
  onReplace: (d: FacilityDetailData) => void;
  /** Clock for date wording; tests pin it. */
  now?: Date;
}

/** Presentational facility record (no data fetching, no router). */
export function FacilityBody({ detail: d, from, back, onReload, onReplace, now }: FacilityBodyProps) {
  // Excerpt anchors (#ex-…) and claims (#claim-n) open and focus on load and on every hash change.
  useHashTarget(true);
  const fac = d.facility;
  const prep = d.callPrep ?? null;
  const place = placeOf(fac.city, fac.state);
  const address = [fac.addressLine, [place, fac.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const orgId = dncOrgId(fac);
  const review = reviewState(d);
  const held = review.status !== "eligible";
  const route = bestRouteOf(d);
  // The plant's clock is the contact's only for the site's own switchboard; a documented zone on the route wins.
  const clock = fac.bestPhone ? routeClock(route, fac.timezone) : null;
  const next = facilityNextAction(d);
  // The match reason for the search the rep came from (else the first eligible match), in call prep (fallback only).
  const whyLine = prep ? null : primaryMatchLine(d.matchReasons, from);
  const zone = fac.territory?.zone ?? fac.territoryZone ?? null;
  const operator = operatorIfDistinct(fac.name, fac.operatorName);
  const addrEv = addressEvidence(fac.addressLine, d.evidence);
  const evidence = allEvidence(d);
  const usage = evidenceUsage(d.matchReasons);
  const crmStatus = d.crm.rows.length === 0 && d.crm.status === "unknown" ? "unknown" : d.crm.status;
  const owner = d.crm.owner ?? fac.accountOwner;
  const identity = identityLine({ facilityName: fac.name, city: fac.city, state: fac.state, territoryStatus: fac.territoryStatus, zone, isReference: false });
  const type = facilityTypeText(fac);
  const tags = splitFacilityTags(d.tags);

  // The fit: one supported reason with its year, shown once, at the top (decision 9). From call prep, else from the
  // leading match (the search the rep came from, else the first eligible one).
  const leading = orderMatchReasons(d.matchReasons, from).primary;
  const fit = prep?.whyThisSite ?? leading?.fit ?? null;
  const noEligible = noEligibleMatch(d.matchReasons);
  const addPrimary = !(fac.dnc || held || crmStatus === "customer" || noEligible);

  const frontPageIds = new Set<string>([...(fit?.evidenceIds ?? []), ...(addrEv ? [addrEv.id] : [])]);
  const index = sourceIndex(evidence, { frontPageIds });
  const sources = sourceCount(evidence);

  // After a review decision the record reloads; the outcome is announced and takes focus (the banner may go away).
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const addressNode = address ? (
    <span className={f.claim}>
      <span>{address}</span>
      {addrEv?.source ? (
        <ClaimSource
          source={addrEv.source}
          quote={addrEv.quote}
          retrievedAt={addrEv.retrievedAt}
          dates="kind"
          field="address"
          status={addrEv.status}
          observedAt={addrEv.observedAt}
          now={now}
          attribution="short"
          evidenceId={addrEv.id}
          claimId={CLAIM.address}
          claimLabel={address}
        />
      ) : null}
    </span>
  ) : (
    <span className="muted">
      Street address not found<span aria-hidden="true"> ?</span>
      <span className="sr-only"> (unverified)</span>
    </span>
  );
  const typeNode = type.unconfirmed ? (
    <Uncertain>{type.text}</Uncertain>
  ) : (
    <span className="inline" style={{ gap: 6 }}>
      {type.text}
      <EvidenceBadge status={fac.facilityTypeStatus} />
    </span>
  );
  const actions = (
    <div className={f.actions}>
      {/* Never the primary action for a site that is not a cold call (do not contact, held, a Formic customer) or
          that no saved match makes eligible yet. */}
      <AddToCampaign
        facilityIds={[fac.id]}
        onAdded={onReload}
        variant={addPrimary ? "primary" : "secondary"}
        blockedReason={addBlockedReason(review)}
        fromSearchId={fromSearchId(from)}
        suggestedName={pickerSuggestedName(d, from)}
      />
      {noEligible && !held ? (
        <span className="small muted" data-field="no-eligible-match">
          {NO_ELIGIBLE_MATCH_YET}
        </span>
      ) : null}
      {d.campaigns.length ? (
        <span className="small muted">
          In{" "}
          {d.campaigns.map((c, i) => (
            <span key={c.id}>
              {i ? ", " : ""}
              <Link href={`/campaigns/${encodeURIComponent(c.id)}?f=${encodeURIComponent(fac.id)}`}>{c.name}</Link>
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );

  return (
    <main className="app-main">
      <SourceIndexProvider index={index}>
        <div className={f.page}>
          {back}

          <header className={f.head}>
            <h1>{fac.name}</h1>
            {operator ? <p className={f.operatorLine}>Operated by {operator}</p> : null}
            {identity ? (
              <p className={f.identity} data-field="identity-line" data-territory={fac.territoryStatus}>
                <MapPin size={ICON} aria-hidden />
                <span>{identity}</span>
              </p>
            ) : null}
            {fit ? (
              <p className={f.fit}>
                <span data-field="fit">{fit.text}</span> <ClaimAttribution evidenceIds={fit.evidenceIds} claimId={CLAIM.fit} claimLabel={fit.text} />
                {fit.caveat ? (
                  <>
                    {" "}
                    <span data-field="packing-caveat">
                      <Uncertain>{fit.caveat}</Uncertain>
                    </span>
                  </>
                ) : null}
              </p>
            ) : null}
            {/* Only consequential status here (decision 9): an unknown CRM status or a new lead adds nothing. */}
            <ul className={f.status} aria-label="Status">
              {crmStatus !== "unknown" ? (
                <li data-crm={crmStatus}>
                  {CRM_LABEL[crmStatus]}
                  {crmStatus === "customer" && owner ? ` · ${owner}` : ""}
                </li>
              ) : null}
              {fac.dnc ? (
                <li className={f.statusBad}>
                  <ShieldBan size={ICON} aria-hidden />
                  {DNC_LABEL}
                </li>
              ) : null}
              {held ? (
                <li className={f.statusWarn} data-review={review.status}>
                  <AlertTriangle size={ICON} aria-hidden />
                  {FACILITY_REVIEW_LABEL[review.status]}
                </li>
              ) : null}
              {fac.leadStatus !== "new" ? <li>{LEAD_LABEL[fac.leadStatus]}</li> : null}
              <li>
                <ProvenanceBadge provenance={fac.provenance} demo={fac.isDemo} />
              </li>
            </ul>
            {/* Below 1100 px the number and opener can fall under the first screen: a labeled shortcut to them. */}
            {prep ? (
              <a href="#call-prep" className={f.jump}>
                <ArrowDown size={ICON} aria-hidden />
                {JUMP_TO_NUMBER}
              </a>
            ) : (
              <a href="#prep-next" className={f.jump}>
                <ArrowDown size={ICON} aria-hidden />
                {whyLine ? "Jump to next action and match reason" : "Jump to next action"}
              </a>
            )}
          </header>

          {notice ? (
            <p className={f.notice} role="status" tabIndex={-1} ref={noticeRef}>
              {notice}
            </p>
          ) : null}

          <ReviewBanner
            facilityId={fac.id}
            name={fac.name}
            review={review}
            verifyQuestion={prep?.verifyQuestion ?? null}
            onDecided={(msg) => {
              setNotice(msg);
              onReload();
            }}
          />

          <section id="call-prep" className={f.prep} aria-labelledby="fac-prep-h">
            <h2 id="fac-prep-h" className={f.prepTitle}>
              Call prep
            </h2>

            {prep ? (
              <>
                {/* A state the call prep itself does not state (a linked record, a due callback, a booked meeting). */}
                {!next.route && !prep.restriction && prep.siteVerified ? (
                  <div className={f.statusLine} data-prep="next" id="prep-next">
                    <p className={f.nextAction} data-tone={next.tone}>
                      {next.text}
                    </p>
                  </div>
                ) : null}
                <CallPrepBlock prep={prep} now={now} verifyQuestionAt={bannerAsksIdentity(review, prep.verifyQuestion) ? "verify-question" : null}>
                  <div className={f.row} data-prep="site">
                    <h3 className={f.rowLabel}>Site</h3>
                    <div className={f.rowValue}>
                      <p>{addressNode}</p>
                      {/* A bare "Type unconfirmed" the call prep's caveats already state at the number is not repeated. */}
                      {type.unconfirmed && prep.caveats.some((x) => x.trim() === type.text) ? null : <p className={f.siteMeta}>{typeNode}</p>}
                    </div>
                  </div>
                </CallPrepBlock>
              </>
            ) : (
              <>
                <div className={f.row} data-prep="site">
                  <h3 className={f.rowLabel}>Site</h3>
                  <div className={f.rowValue}>
                    <p>{addressNode}</p>
                    {/* The territory and zone are in the identity line right above; the type and its status here. */}
                    <p className={f.siteMeta}>{typeNode}</p>
                  </div>
                </div>

                <div className={f.row} data-prep="route">
                  <h3 className={f.rowLabel}>Contact route</h3>
                  <div className={f.rowValue}>
                    {fac.bestPhone ? (
                      <>
                        <p className={f.phoneLine}>
                          <span className={f.bigPhone} style={fac.dnc ? { textDecoration: "line-through" } : undefined}>
                            {fac.bestPhone.display}
                            {fac.bestPhone.extension ? <span className="small"> ext. {fac.bestPhone.extension}</span> : null}
                          </span>
                          {/* "Local time" only where this line rings (a documented zone, or the site's own switchboard);
                              otherwise the plant's clock, labeled "Site time" so it never reads as the contact's. */}
                          {clock ? (
                            <span className={`${f.localTime} tnum`} data-field={clock.scope === "route" ? "local-time" : "site-time"}>
                              {clockLabel(clock)} {localClock(clock.timeZone)}
                            </span>
                          ) : null}
                        </p>
                        <p className={f.keyMeta}>
                          <span className="strong" title={route ? ROUTE_TYPE_HELP[route.routeType] : undefined}>
                            {route ? ROUTE_TYPE_LABEL[route.routeType] : PHONE_KIND_LABEL[fac.bestPhone.kind]}
                          </span>
                          {route ? <span>{ROUTE_BASIS_LABEL[routeBasis(route)]}</span> : null}
                          {route && routeLabelToShow(route) ? <span>{routeLabelToShow(route)}</span> : null}
                        </p>
                        {/* A re-typed route's history is under Route details in Contacts & routes (B20). */}
                        {/* What a company or corporate line is for, unless the next action right below already says it. */}
                        {route && !next.route && (route.routeType === "company_line" || route.routeType === "corporate_office") ? <p className={f.hint}>{ROUTE_TYPE_HELP[route.routeType]}</p> : null}
                        {route ? <RouteSource href={route.sourceUrl} dates={routeDatesText(route, d.evidence, now) ?? (fac.bestPhone.sourceDate ? `Source date ${fmtDateWithYear(fac.bestPhone.sourceDate)}` : "Date unknown")} /> : null}
                      </>
                    ) : (
                      <p className={f.needsNumber}>
                        <PhoneOff size={ICON} aria-hidden />
                        {NEEDS_NUMBER_LABEL}
                      </p>
                    )}
                  </div>
                </div>

                <div className={`${f.row} ${f.anchorRow}`} data-prep="next" id="prep-next">
                  <h3 className={f.rowLabel}>Next action</h3>
                  <div className={f.rowValue}>
                    <p className={f.nextAction} data-tone={next.tone}>
                      {next.text}
                    </p>
                  </div>
                </div>

                {whyLine ? (
                  <div className={f.row} data-prep="why">
                    <h3 className={f.rowLabel}>Match reason</h3>
                    <div className={f.rowValue}>
                      <p className={whyLine.held ? f.whyHeld : undefined}>
                        {whyLine.held ? <span className="strong">{RESULT_REVIEW_LABEL.needs_review}: </span> : null}
                        {whyLine.workflow ? <span className="strong">{whyLine.workflow} — </span> : null}
                        {whyLine.text}
                        {whyLine.scope ? (
                          <>
                            {" "}
                            <ScopeChip scope={whyLine.scope.scope} year={whyLine.scope.year} />
                          </>
                        ) : null}
                      </p>
                      <p className={f.whyMeta}>
                        {whyLine.kindText ? <span data-field="match-kind">{whyLine.kindText}</span> : null}
                        <span>
                          {whyLine.fromSearch ? "From " : "In "}
                          <Link href={searchHref(whyLine.searchId)}>{whyLine.searchName}</Link>
                        </span>
                        <a href="#match-h">
                          Full reason and evidence{d.matchReasons.length > 1 ? ", other searches" : ""}
                        </a>
                      </p>
                    </div>
                  </div>
                ) : null}
              </>
            )}

            {actions}
          </section>

          <div className={f.stack}>
            {d.matchReasons.length ? <MatchReasons reasons={d.matchReasons} from={from} now={now} fitShown={!!fit} /> : null}
            <ContactsRoutes detail={d} onReplace={onReplace} onChanged={onReload} />
            {d.followUps.length ? <FollowUps followUps={d.followUps} /> : null}
            {d.history.length ? <HistoryTimeline history={d.history} timeZone={fac.timezone} /> : null}
          </div>

          <div className={f.discs}>
            <Disc id="territory-h" title="Territory basis">
              <dl className={f.kv}>
                <dt>Status</dt>
                <dd>{territoryText(fac.territory.status, fac.territory.zone)}</dd>
                <dt>Method</dt>
                <dd>{TERRITORY_METHOD_LABEL[fac.territory.method]}</dd>
                {fac.territory.evidence ? (
                  <>
                    <dt>Evidence</dt>
                    <dd>{fac.territory.evidence}</dd>
                  </>
                ) : null}
                {fac.lat != null && fac.lng != null ? (
                  <>
                    <dt>Point</dt>
                    <dd className="tnum">
                      {fac.lat.toFixed(5)}, {fac.lng.toFixed(5)}
                    </dd>
                  </>
                ) : null}
                <dt>Checked</dt>
                <dd className="tnum">{fac.territory.checkedAt ? fmtDateWithYear(fac.territory.checkedAt) : "Not checked"}</dd>
              </dl>
            </Disc>

            <Disc id="orgs-h" title="Ownership and aliases">
              <dl className={f.kv}>
                <dt>Operator</dt>
                <dd>{fac.operatorName ?? <span className="muted">?</span>}</dd>
                <dt>Brand</dt>
                <dd>{fac.brandName ?? <span className="muted">?</span>}</dd>
                <dt>Parent</dt>
                <dd>{fac.parentName ?? <span className="muted">?</span>}</dd>
                {fac.aliases.length ? (
                  <>
                    <dt>Also known as</dt>
                    <dd>{fac.aliases.join(", ")}</dd>
                  </>
                ) : null}
                {review.originalName && review.originalName !== fac.name ? (
                  <>
                    <dt>Name on the source page</dt>
                    <dd>{review.originalName}</dd>
                  </>
                ) : null}
                {fac.website ? (
                  <>
                    <dt>Website</dt>
                    <dd>
                      <a href={/^https?:\/\//.test(fac.website) ? fac.website : `https://${fac.website}`} target="_blank" rel="noopener noreferrer nofollow">
                        {fac.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                        <span className="sr-only"> (opens in new tab)</span>
                      </a>
                    </dd>
                  </>
                ) : null}
              </dl>
            </Disc>

            {tags.supported.length + tags.unconfirmed.length ? (
              <Disc id="tags-h" title="Products and work steps" count={tags.supported.length + tags.unconfirmed.length}>
                {tags.supported.length ? (
                  <ul className={f.tags} aria-label="Tags">
                    {tags.supported.map((t) => (
                      <li key={`${t.kind}:${t.value}`} className={f.tag}>
                        <span className={f.tagKind}>{t.kind.replace(/_/g, " ")}</span>
                        {t.value}
                        {/* A verified tag whose evidence the review does not accept is not confirmation (decision 6). */}
                        {t.acceptance === "weak" || t.acceptance === "rejected" ? (
                          <span className={f.tagNote} data-acceptance={t.acceptance}>
                            · {t.acceptance === "weak" ? "weak evidence" : "not used as support"}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {/* Inferred tags: one amber line with its words (decision 10, V10), never grey dashed "Bagging ?" pills. */}
                <NotConfirmedLine items={tags.unconfirmed} className={f.unconfirmedLine} field="unconfirmed-tags" />
              </Disc>
            ) : null}

            <Disc id="crm-h" title="CRM record">
              <CrmBlock crm={d.crm} />
            </Disc>

            {d.formicReferences.length ? (
              <Disc id="refs-h" title="Formic references" count={d.formicReferences.length}>
                <FormicRefs refs={d.formicReferences} />
              </Disc>
            ) : null}

            {d.briefs.length ? (
              <Disc id="briefs-h" title="Briefs" count={d.briefs.length}>
                <ul className={f.list}>
                  {d.briefs.map((b) => (
                    <li key={b.id} className={f.listItem}>
                      <div className="inline" style={{ justifyContent: "space-between" }}>
                        <Link href={briefHref(b.id)} className="strong">
                          {briefTitle(b)}
                        </Link>
                        <span className="inline">
                          {b.status !== "ready" ? <StatusPill status={briefStatusLabel(b.status)} /> : null}
                          <ProvenanceBadge provenance={b.provenance} />
                          <span className="small muted tnum">Researched {fmtDateWithYear(b.asOf)}</span>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </Disc>
            ) : null}

            <Disc id="apollo-h" title="Find people · Apollo">
              <EnrichPanel facilityId={fac.id} onEnriched={onReload} />
            </Disc>

            <Disc id="dnc-h" title="Do not contact" open={fac.dnc}>
              <DncControl orgId={orgId} dnc={fac.dnc} reason={fac.dncReason} onChanged={onReload} />
            </Disc>

            <Disc id="evidence-h" title="Evidence" count={evidence.length ? `${sources} ${sources === 1 ? "source" : "sources"}` : 0}>
              <GroupedEvidence evidence={evidence} index={index} usedIn={usage} now={now} collapsedSources />
            </Disc>
          </div>
        </div>
      </SourceIndexProvider>
    </main>
  );
}
