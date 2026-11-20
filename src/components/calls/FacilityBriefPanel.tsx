"use client";
/**
 * The selected facility, arranged for the call in reading order: who and why (name, place, site time, territory,
 * the one supported fact with its year for a prospect, else the reason it is up now), a due callback (when, who and
 * who referred them, the prior note), the number with Call / Copy number and directly beneath it the routing
 * instruction (route type + who to ask for), one quiet line of basis and dates, the prior note, the opener (the one
 * peach callout), then Log outcome after a clear gap. Sources and older activity load on demand.
 * The clock follows the shared call prep (callClock): a line with a clock of its own (a zone documented in its label,
 * or the site's switchboard) shows "Local time …" beside the number, as on the facility page and the brief; otherwise
 * the header keeps "Site time …" with the place, apart from the route.
 * Opening the dialer or copying the number is logged as a dial, not an attempt: an attempt counts once an outcome
 * is saved. Labels come from src/lib/client/vocabulary.ts. Internal to the Calls workbench.
 */
import Link from "next/link";
import { useCallback, useState, type ReactNode, type RefObject } from "react";
import { Building2, CalendarClock, ChevronRight, CircleCheck, CircleHelp, Clock, Copy, FlaskConical, Mail, Map as MapIcon, PhoneOff, RotateCcw, SkipForward, StepForward, UserPlus } from "lucide-react";
import type { ActivityView, CallPrepView, FacilityDetail, FollowUpView, QueueItem, QueueRoute, SaveCallResponse } from "@/lib/api-types";
import { api } from "@/lib/client/api";
import { fmtShortDate, operatorIfDistinct, plural } from "@/lib/client/format";
import { ASK_FOR, CRM_LABEL, NEEDS_A_NUMBER, ONCE_ROUTED, PROVENANCE_LABEL, ROUTE_TYPE_LABEL, routeAgeLabel, territoryText } from "@/lib/client/vocabulary";
import { askForPhrase, routingInstruction, sitePhrase } from "@/lib/callprep";
import { EvidenceBadge, ErrorNotice, Pill, ProvenanceBadge, SourceLink, Spinner, Uncertain } from "@/components/ui";
import { ICON, ICON_LG, Icons } from "@/components/ui/icons";
import { guideHref } from "@/components/workflow/guideNav";
import { clockLabel, routeClock, type RouteClock } from "@/components/facility/facilityModel";
import { NotConfirmedLine } from "@/components/facility/NotConfirmedLine";
import { LocalClock } from "./LocalClock";
import { OutcomeForm } from "./OutcomeForm";
import { contactLine, dateWithAge, outcomeLabel, placeLabel, routeDatesLine } from "./queue";
import { daysOverdue, fmtCallbackWhen, fmtDayTime, type OutcomeDraft } from "./outcome";
import { copyToClipboard } from "./browser";
import s from "./calls.module.css";

interface Props {
  item: QueueItem;
  blockId: string | null;
  campaignId: string | null;
  formOpen: boolean;
  formAutoFocus: boolean;
  busy: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onOpenForm: (focus: boolean) => void;
  onCloseForm: () => void;
  onSaved: (res: SaveCallResponse, draft: OutcomeDraft) => void;
  onSkip: () => void;
  onUndoSkip: () => void;
  /** Done items: jump to the next call in the queue. */
  onNext: (() => void) | null;
  /** Phone layout: back to the list. */
  onBack: (() => void) | null;
  notify: (msg: string) => void;
  /** Where "How to log a call" returns to (this queue and call: path + query); omitted → no way back is offered. */
  helpFrom?: string | null;
  /** The queue's clock (QueueView.generatedAt), so callback day words match the server's labels; defaults to now. */
  now?: Date;
}

export function FacilityBriefPanel(p: Props) {
  const { item, formOpen } = p;
  const now = p.now ?? new Date();
  const [say, setSay] = useState<"opener" | "followups" | "voicemail">("opener");
  const [detail, setDetail] = useState<FacilityDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [dialed, setDialed] = useState<null | "tel_link" | "copy">(null);

  const loadDetail = useCallback(async () => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      setDetail(await api<FacilityDetail>(`/api/facilities/${encodeURIComponent(item.facilityId)}`));
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : String(e));
    } finally {
      setDetailLoading(false);
    }
  }, [item.facilityId]);

  const ensureDetail = () => {
    if (!detail && !detailLoading) void loadDetail();
  };

  const route = item.route;
  const phone = route?.phone ?? null;
  const tel = route?.telUri ?? (phone ? `tel:${phone.e164}${phone.extension ? `;ext=${phone.extension}` : ""}` : null);
  const done = item.blockState === "done";
  const skipped = item.blockState === "skipped";
  // Exactly one filled orange action per state.
  const primary: "save" | "next" | "call" | "log" = formOpen ? "save" : done && p.onNext ? "next" : tel ? "call" : "log";

  const logDial = (method: "tel_link" | "copy") => {
    setDialed(method);
    api("/api/dial", {
      method: "POST",
      keepalive: true,
      json: { facilityId: item.facilityId, routeId: route?.routeId ?? null, phoneId: phone?.id ?? null, contactId: item.contact.id ?? route?.contactId ?? null, method },
    }).catch(() => {
      /* logging a dial is best-effort; it never blocks the call */
    });
  };

  const onCall = () => {
    logDial("tel_link");
    if (!formOpen) p.onOpenForm(false);
  };

  const onCopy = async () => {
    if (!phone) return;
    const text = phone.extension ? `${phone.display} ext. ${phone.extension}` : phone.display;
    const ok = await copyToClipboard(text);
    p.notify(ok ? `Copied ${text}` : "Copy failed — select the number instead");
    if (ok) logDial("copy");
  };

  const who = contactLine(item.contact);
  const place = placeLabel(item.city, item.state);
  const lastAt = item.lastTouch ? dateWithAge(item.lastTouch.at) : { date: "", age: null };
  const due = item.dueFollowUp && item.dueFollowUp.status === "open" ? item.dueFollowUp : null;
  const overdue = due ? overdueText(due.dueAt, due.dueTimezone, now) : null;
  const referrer = due?.referrer ?? item.referral?.referrer ?? null;
  const prospect = item.bucket === "prospect";
  // The shared call prep (decision 6) drives prospects; callbacks and referrals keep their personal lines.
  const prep = prospect ? (item.callPrep ?? null) : null;
  const routeLine = route ? routingLine(item, prep, referrer) : null;
  const ageLabel = routeAgeLabel(prep?.route?.datedAt ?? null, now);
  const fit = prep?.whyThisSite ?? null;
  const question = prep?.question && !item.opener.includes(prep.question) ? prep.question : null;
  // The prior note leads the talk track when there is one (K34); the banner's own note is not repeated.
  const lastNote = item.lastTouch?.notes && item.lastTouch.notes !== due?.priorNotes ? item.lastTouch.notes : null;
  const referralReason = !due && item.referral?.reason ? item.referral.reason : null;
  const lastFirst = !!lastNote || !!referralReason;
  const bannerWho = due ? callbackPersonLine(item, due, referrer) : null;
  // Whose clock (K35, decision 6): the line's own clock sits beside the number it belongs to; the site's clock stays
  // with the place. Without a number on screen the site's clock is the one shown.
  const clock = callClock(item);
  const lineClock = clock.scope === "route" && !!phone && !!tel ? clock : null;

  const last = (
    <>
      <span className={s.flabel}>Last</span>
      <p className={`${s.fvalue} ${s.lastTouch}`} data-field="last-touch">
        {item.lastTouch ? (
          <>
            <strong>{outcomeLabel(item.lastTouch.outcome)}</strong>
            <span className="tnum">
              {" "}
              · {lastAt.date}
              {lastAt.age ? ` (${lastAt.age})` : null}
            </span>
            {item.lastTouch.campaignName ? <> · {item.lastTouch.campaignName}</> : null}
            {lastNote ? <> — {truncateText(lastNote, 160)}</> : null}
          </>
        ) : (
          "No calls yet"
        )}
        {referralReason ? <span className={s.lastReason}>{referralReason}</span> : null}
      </p>
    </>
  );

  const context = (
    <div className={s.context}>
      {p.onBack ? (
        <div className={s.backBar}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onBack}>
            <Icons.back size={ICON} aria-hidden /> Queue
          </button>
        </div>
      ) : null}

      <div className={s.bhead}>
        <div className={s.bnameRow}>
          <h2 className={s.bname} ref={p.headingRef} tabIndex={-1}>
            {item.facilityName || item.operatorName || "Unnamed facility"}
          </h2>
          {item.provenance === "fixture" ? (
            <Pill tone="warn" icon={FlaskConical}>
              {PROVENANCE_LABEL.fixture}
            </Pill>
          ) : null}
          {done ? (
            <span className={`meta ${s.blockState}`}>
              <CircleCheck size={ICON} aria-hidden />
              Logged
            </span>
          ) : null}
          {skipped ? (
            <span className={`meta ${s.blockState}`}>
              <SkipForward size={ICON} aria-hidden />
              Skipped
            </span>
          ) : null}
          {item.crm.status === "customer" ? (
            <Pill tone="info" icon={CircleCheck}>
              {CRM_LABEL.customer}
              {item.crm.owner ? ` · ${item.crm.owner}` : ""}
            </Pill>
          ) : null}
        </div>
        <p className={s.meta}>
          {operatorIfDistinct(item.facilityName || item.operatorName, item.operatorName) ? (
            <span>
              <Building2 size={ICON} aria-hidden />
              {item.operatorName}
            </span>
          ) : null}
          {place ? (
            <span>
              <Icons.site size={ICON} aria-hidden />
              {place}
            </span>
          ) : null}
          {lineClock ? null : (
            <span data-field="site-time">
              <Clock size={ICON} aria-hidden />
              <LocalClock timeZone={item.timezone} label={clockLabel({ scope: "site" })} showLabel />
            </span>
          )}
          <span>
            <MapIcon size={ICON} aria-hidden />
            {territoryText(item.territoryStatus)}
          </span>
        </p>
        {!due ? (
          fit ? (
            <p className={s.why} data-prep="fact">
              <span className="sr-only">Why this site: </span>
              <span data-field="fit">{fit.text}</span>
              {fit.caveat ? (
                <span className={s.fitCaveat} data-field="packing-caveat">
                  <Uncertain>{fit.caveat}</Uncertain>
                </span>
              ) : null}
            </p>
          ) : (
            <p className={s.why}>
              <span className="sr-only">Why now: </span>
              {item.reason}
            </p>
          )
        ) : null}
      </div>

      {due ? (
        <div className={s.banner} role="note" aria-label="Callback due" data-field="callback-banner">
          <p className={s.bannerTitle}>
            <CalendarClock size={ICON} aria-hidden />
            Callback due · <time dateTime={due.dueAt}>{fmtCallbackWhen(due.dueAt, due.dueTimezone, now)}</time>
            {due.windowNote ? <span className="muted">· {due.windowNote}</span> : null}
            {overdue ? <span className="muted">· {overdue}</span> : null}
          </p>
          {bannerWho ? (
            <p data-field="callback-who">
              {bannerWho.person}
              {referrer ? (
                <>
                  {bannerWho.person ? " · " : ""}
                  <span>Referred by {referrer}</span>
                  {bannerWho.referredOn ? <span className="tnum"> on {bannerWho.referredOn}</span> : null}
                </>
              ) : null}
            </p>
          ) : (
            <p>{item.reason}</p>
          )}
          {due.priorNotes ? <p className="quote">{due.priorNotes}</p> : null}
          {due.attempts > 0 ? <p className="small muted tnum">{plural(due.attempts, "earlier try", "earlier tries")}</p> : null}
        </div>
      ) : null}

      <div className={s.dialBlock} data-field="dial-block">
        {phone && tel ? (
          <>
            <div className={s.dial}>
              <span className={s.numberGroup}>
                <span className={s.number} data-prep="number">
                  {phone.display}
                  {phone.extension ? <span className={s.ext}>ext. {phone.extension}</span> : null}
                </span>
                {lineClock ? (
                  <span className={s.numberClock} data-field="local-time">
                    <LocalClock timeZone={lineClock.timeZone} label={clockLabel(lineClock)} showLabel />
                  </span>
                ) : null}
              </span>
              <div className={s.dialBtns}>
                <a href={tel} className={`btn btn-lg ${primary === "call" ? "btn-primary" : ""}`} onClick={onCall}>
                  <Icons.route size={ICON_LG} aria-hidden /> Call
                </a>
                <button type="button" className="btn btn-lg" onClick={() => void onCopy()}>
                  <Copy size={ICON} aria-hidden /> Copy number
                </button>
              </div>
            </div>
            {routeLine ? (
              <p className={s.routeLine} data-prep="route-line">
                {routeLine}
              </p>
            ) : null}
            {item.referral && !due ? (
              <p className={s.subline}>
                <UserPlus size={ICON} aria-hidden />
                Referred by {item.referral.referrer ?? "?"}
                <span className="tnum">· {fmtShortDate(item.referral.at)}</span>
              </p>
            ) : null}
            <RouteMeta route={route!} ageLabel={ageLabel} />
            {dialed ? (
              <p className={s.dialNote} data-dialed={dialed}>
                Logged as a dial, not an attempt. Save an outcome to count the attempt.
              </p>
            ) : null}
          </>
        ) : prep?.restriction?.kind === "needs_number" || (prospect && !phone) ? (
          <div className={s.needsNumber} data-field="needs-number">
            <Uncertain>{NEEDS_A_NUMBER}</Uncertain>
            <span>
              {prep?.restriction?.text ?? (prep?.askFor ? `${ASK_FOR} ${prep.askFor.text}` : null)}{" "}
              <Link href={`/facilities/${item.facilityId}`}>Add one on the facility page</Link>
            </span>
          </div>
        ) : (
          <div className="notice notice-warn">
            <PhoneOff size={ICON} aria-hidden style={{ flex: "none", marginTop: 2 }} />
            <span>
              No callable number. <Link href={`/facilities/${item.facilityId}`}>Add one on the facility page</Link>
            </span>
          </div>
        )}
        {item.fallbackRoute ? <Fallback route={item.fallbackRoute} /> : null}
      </div>

      <div className={s.fields}>
        {lastFirst ? last : null}
        <span className={s.flabel}>Say</span>
        <div className={s.fvalue}>
          {item.followUpQuestions.length || item.voicemail ? (
            <div className={s.sayTabs} role="group" aria-label="Talk track">
              <button type="button" aria-pressed={say === "opener"} onClick={() => setSay("opener")}>
                Opener
              </button>
              {item.followUpQuestions.length ? (
                <button type="button" aria-pressed={say === "followups"} onClick={() => setSay("followups")}>
                  Follow-ups
                </button>
              ) : null}
              {item.voicemail ? (
                <button type="button" aria-pressed={say === "voicemail"} onClick={() => setSay("voicemail")}>
                  Voicemail
                </button>
              ) : null}
            </div>
          ) : null}
          {say === "followups" && item.followUpQuestions.length ? (
            <ul className={s.followUps}>
              {item.followUpQuestions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          ) : say === "voicemail" && item.voicemail ? (
            <p className={`say ${s.opener} ${s.openerSmall}`} data-prep="say">
              {item.voicemail}
            </p>
          ) : (
            <p className={`say ${s.opener}`} data-prep="say">
              {item.opener}
              {question ? (
                <span className="say-question" data-prep="question">
                  {ONCE_ROUTED} {question}
                </span>
              ) : null}
            </p>
          )}
          {say === "opener" && prep?.questionCaveat ? (
            <p className={s.sayCaveat} data-prep="caveat">
              <Uncertain>{prep.questionCaveat}</Uncertain>
            </p>
          ) : null}
        </div>

        {lastFirst ? null : last}
      </div>

      {done && p.onNext ? (
        <div className={s.stateNote}>
          <CircleCheck size={ICON} aria-hidden />
          Logged in this block{item.lastTouch ? ` · ${outcomeLabel(item.lastTouch.outcome)}` : ""}
        </div>
      ) : null}

      <div className={s.actions}>
        {primary === "next" ? (
          <button type="button" className="btn btn-primary btn-lg" onClick={p.onNext!}>
            <StepForward size={ICON_LG} aria-hidden /> Next call
          </button>
        ) : null}
        {!formOpen ? (
          <button type="button" className={`btn ${primary === "log" ? "btn-primary btn-lg" : ""}`} onClick={() => p.onOpenForm(true)}>
            <Icons.logOutcome size={ICON} aria-hidden /> Log outcome
          </button>
        ) : null}
        {item.blockState === "pending" ? (
          <button type="button" className="btn btn-ghost" onClick={p.onSkip} disabled={p.busy || !p.blockId}>
            <SkipForward size={ICON} aria-hidden /> Skip
          </button>
        ) : null}
        {skipped ? (
          <button type="button" className="btn btn-ghost" onClick={p.onUndoSkip} disabled={p.busy || !p.blockId}>
            <RotateCcw size={ICON} aria-hidden /> Return to queue
          </button>
        ) : null}
        <span className={s.links}>
          {item.briefId ? (
            <Link href={`/research/briefs/${item.briefId}`}>
              <Icons.brief size={ICON} aria-hidden /> Open brief
            </Link>
          ) : null}
          <Link href={`/facilities/${item.facilityId}`}>
            <Icons.site size={ICON} aria-hidden /> Facility
          </Link>
          {/* Operating guide chapter; ?from brings the rep back to this queue and this call. */}
          <Link href={guideHref("call-and-log", p.helpFrom)}>
            <CircleHelp size={ICON} aria-hidden /> How to log a call
          </Link>
        </span>
      </div>
    </div>
  );

  return (
    <article className={s.brief} aria-label={item.facilityName}>
      <div className={s.briefInner} data-form={formOpen ? "open" : "closed"}>
        {context}
        {formOpen ? (
          <div className={s.formCol}>
            <OutcomeForm item={item} blockId={p.blockId} campaignId={p.campaignId} autoFocus={p.formAutoFocus} onSaved={p.onSaved} onCancel={p.onCloseForm} />
          </div>
        ) : null}
      </div>

      <div className={s.disclosures}>
        <details className={s.disclosure} onToggle={(e) => (e.currentTarget.open ? ensureDetail() : undefined)}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            Sources
          </summary>
          <div className={s.disclosureBody}>
            <Sources item={item} detail={detail} loading={detailLoading} error={detailError} onRetry={() => void loadDetail()} />
          </div>
        </details>
        <details className={s.disclosure} onToggle={(e) => (e.currentTarget.open ? ensureDetail() : undefined)}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={s.chev} />
            History
          </summary>
          <div className={s.disclosureBody}>
            <History detail={detail} loading={detailLoading} error={detailError} onRetry={() => void loadDetail()} now={now} />
          </div>
        </details>
      </div>
    </article>
  );
}

/**
 * The routing instruction under the number (K30): the shared call prep's for a prospect ("Company line · Ask for the
 * Oakland bakery, then the production or packing manager"), else the same wording built from the queue's route and
 * contact (callbacks and referrals name their person).
 */
export function routingLine(item: QueueItem, prep: CallPrepView | null, referrer: string | null): string | null {
  if (prep?.routingInstruction) return prep.routingInstruction;
  const route = item.route;
  if (!route) return null;
  const askFor = askForPhrase({ contactName: item.contact.name, contactTitle: item.contact.title ?? item.contact.targetRole, role: item.contact.targetRole });
  const site = sitePhrase({ facilityName: item.facilityName, city: item.city, noun: "site" });
  return routingInstruction({ routeType: route.routeType, askFor, site, referrer }, "call");
}

/**
 * The clock the call screen shows, by the same rule as the shared call prep (buildCallPrep → routeClock): the call
 * prep's own route.timeZone / timeScope when it describes the number on screen; otherwise routeClock applied to the
 * queue's route (a callback's direct line documented as "Eastern time" rings on Eastern time, as its callback zone
 * defaults to — outcome.ts defaultCallbackZone); the site's clock when there is no route. Scope "route" reads
 * "Local time" beside the number; scope "site" reads "Site time" with the place.
 */
export function callClock(item: Pick<QueueItem, "timezone" | "route" | "callPrep">): RouteClock {
  const prepRoute = item.callPrep?.route ?? null;
  if (prepRoute?.timeZone && item.route && prepRoute.routeId === item.route.routeId) {
    return { timeZone: prepRoute.timeZone, scope: prepRoute.timeScope === "route" ? "route" : "site" };
  }
  return routeClock(item.route, item.timezone) ?? { timeZone: item.timezone, scope: "site" };
}

/**
 * Due banner line 2 (K32): the person and their role, and who referred them on which day. Null when neither the
 * person nor the referrer is known (the banner then keeps the queue's reason).
 */
export function callbackPersonLine(item: QueueItem, due: FollowUpView, referrer: string | null): { person: string | null; referredOn: string | null } | null {
  const c = contactLine(item.contact);
  const person = item.contact.name ? [c.primary, c.secondary].filter(Boolean).join(" · ") : due.contactLabel?.trim() || (c.known ? [c.primary, c.secondary].filter(Boolean).join(" · ") : null);
  if (!person && !referrer) return null;
  const on = referrer ? (item.referral?.at ?? due.createdAt ?? null) : null;
  return { person: person || null, referredOn: on ? fmtShortDate(on) : null };
}

/**
 * One quiet line under the routing instruction: the number's basis and its dates with their kind ("Published · Page
 * date unknown · Retrieved Nov 18, 2026"), the source link, and the route-age caveat when the number's page is old.
 * A retrieval date never reads as a publication date. The route's own label and corrections are under Sources.
 */
function RouteMeta({ route, ageLabel }: { route: QueueRoute; ageLabel: string | null }) {
  return (
    <p className={s.routeMeta}>
      <span className="tnum">{routeDatesLine(route)}</span>
      {ageLabel ? (
        <span data-field="route-age">
          <Uncertain>{ageLabel}</Uncertain>
        </span>
      ) : null}
      {route.sourceUrl && /^https?:\/\//.test(route.sourceUrl) ? (
        <a href={route.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">
          {hostOf(route.sourceUrl)}
          <Icons.external size={ICON} aria-hidden />
          <span className="sr-only">(opens in new tab)</span>
        </a>
      ) : null}
      {route.provenance === "fixture" ? <ProvenanceBadge provenance={route.provenance} /> : null}
    </p>
  );
}

function Fallback({ route }: { route: QueueRoute }) {
  const typeLabel = ROUTE_TYPE_LABEL[route.routeType] ?? route.routeType;
  let body: ReactNode;
  if (route.phone) {
    body = (
      <>
        <strong className="tnum">{route.phone.display}</strong>
        {route.phone.extension ? <span className="tnum"> ext. {route.phone.extension}</span> : null}
      </>
    );
  } else if (route.email) {
    body = (
      <a href={`mailto:${route.email}`}>
        <Mail size={ICON} aria-hidden style={{ verticalAlign: "-3px" }} /> {route.email}
      </a>
    );
  } else {
    body = <span>{route.label}</span>;
  }
  return (
    <p className={s.fallback}>
      Fallback · {route.label && route.label !== typeLabel ? `${typeLabel} (${route.label})` : typeLabel} · {body}
    </p>
  );
}

/** The Sources disclosure's body (exported for render tests). */
export function Sources({
  item,
  detail,
  loading,
  error,
  onRetry,
}: {
  item: QueueItem;
  detail: FacilityDetail | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const reasons = detail?.matchReasons ?? [];
  const route = item.route;
  const typeLabel = route ? (ROUTE_TYPE_LABEL[route.routeType] ?? route.routeType) : null;
  return (
    <>
      {route ? (
        <p className={s.sourceRoute} data-field="route-source">
          <span className="strong">Number</span> · {typeLabel}
          {route.label && route.label !== typeLabel ? <> · {route.label}</> : null}
        </p>
      ) : null}
      {!detail && item.matchReasons.length ? (
        <ul className={s.evList}>
          {item.matchReasons.map((m) => (
            <li key={m.searchName + m.reason}>
              <span className="strong">{m.searchName}</span>
              <span>{m.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {reasons.length ? (
        <ul className={s.evList}>
          {reasons.map((m) => (
            <li key={m.searchId}>
              <span className="strong">
                {m.searchName}
                {m.referenceBriefId ? (
                  <>
                    {" "}
                    · <Link href={`/research/briefs/${m.referenceBriefId}`}>{m.referenceOrgName ? `${m.referenceOrgName} brief` : "Reference brief"}</Link>
                  </>
                ) : null}
              </span>
              <span>{m.sharedWorkflow ? `${m.sharedWorkflow} — ${m.reason}` : m.reason}</span>
              {/* One amber "Not confirmed: …" line in its named group, as on the facility page and the match row (V10). */}
              <NotConfirmedLine items={m.unconfirmed} as="span" className="small" field="unconfirmed" />
              {m.evidence.slice(0, 3).map((ev) =>
                ev.source ? <SourceLink key={ev.id} source={ev.source} retrievedAt={ev.retrievedAt} field={ev.field} status={ev.status} observedAt={ev.observedAt} /> : null,
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {loading ? <Spinner label="Loading sources" /> : null}
      {error ? <ErrorNotice error={error} onRetry={onRetry} /> : null}
      {detail ? (
        detail.evidence.length ? (
          <ul className={s.evList} aria-label="Evidence">
            {detail.evidence.slice(0, 8).map((ev) => (
              <li key={ev.id}>
                <span>{ev.claim}</span>
                <span className="inline small">
                  <EvidenceBadge status={ev.status} />
                  {ev.source ? (
                    <SourceLink source={ev.source} compact retrievedAt={ev.retrievedAt} field={ev.field} status={ev.status} observedAt={ev.observedAt} />
                  ) : (
                    <span className="faint">No source link</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">No stored evidence for this facility.</p>
        )
      ) : null}
    </>
  );
}

function History({
  detail,
  loading,
  error,
  onRetry,
  now,
}: {
  detail: FacilityDetail | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  now: Date;
}) {
  if (loading && !detail) return <Spinner label="Loading history" />;
  if (error) return <ErrorNotice error={error} onRetry={onRetry} />;
  if (!detail) return null;
  const tz = detail.facility.timezone;
  const open = detail.followUps.filter((f) => f.status === "open");
  return (
    <>
      {open.length ? (
        <ul className={s.evList} aria-label="Open follow-ups">
          {open.map((f) => (
            <li key={f.id}>
              <span className="inline">
                <CalendarClock size={ICON} aria-hidden />
                <span className="strong tnum">{fmtDayTime(f.dueAt, f.dueTimezone)}</span>
                {f.isDue ? <Pill tone="warn">Due</Pill> : null}
              </span>
              <span>{[f.action, f.contactLabel].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {detail.history.length ? (
        <ol className={s.timeline} aria-label="Call history">
          {detail.history.map((a) => (
            <HistoryEntry key={a.id} a={a} tz={tz} now={now} />
          ))}
        </ol>
      ) : (
        <p className="muted small">No calls yet</p>
      )}
    </>
  );
}

function HistoryEntry({ a, tz, now }: { a: ActivityView; tz: string; now: Date }) {
  return (
    <li>
      <span className={s.tlHead}>
        <span className="strong">{outcomeLabel(a.outcome)}</span>
        <time className="tnum faint" dateTime={a.occurredAt}>
          {fmtDayTime(a.occurredAt, tz)}
        </time>
        {a.campaignName ? <span className="faint">· {a.campaignName}</span> : null}
      </span>
      {a.answeredBy || a.contactLabel ? <span className="muted">{[a.answeredBy && `Answered: ${a.answeredBy}`, a.contactLabel && `Calling: ${a.contactLabel}`].filter(Boolean).join(" · ")}</span> : null}
      {a.referral ? (
        <span>
          <UserPlus size={ICON} aria-hidden style={{ verticalAlign: "-3px" }} /> Ask for {a.referral.askFor}
          {a.referral.referrer ? ` · from ${a.referral.referrer}` : ""}
        </span>
      ) : null}
      {a.followUp ? (
        <span className="tnum">
          <CalendarClock size={ICON} aria-hidden style={{ verticalAlign: "-3px" }} /> Callback {fmtCallbackWhen(a.followUp.dueAt, a.followUp.dueTimezone, now)} ·{" "}
          {a.followUp.status === "open" ? "open" : a.followUp.status}
        </span>
      ) : null}
      {a.wrongPerson ? <span className="muted">Contact–number pairing retired</span> : null}
      {a.numberDisconnected ? <span className="muted">Number retired (disconnected)</span> : null}
      {a.notes ? <span>{a.notes}</span> : null}
      {a.learned ? <span className="muted">Learned: {a.learned}</span> : null}
      {a.handoffId ? (
        <Link href={`/handoffs/${a.handoffId}`} className="small">
          Open handoff
        </Link>
      ) : null}
    </li>
  );
}

/** "2 days overdue" for a callback missed on an earlier day (in its zone); null when it is due today or later. */
export function overdueText(dueAt: string, tz: string, now: Date): string | null {
  const n = daysOverdue(dueAt, tz, now);
  return n > 0 ? `${plural(n, "day")} overdue` : null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

function truncateText(v: string, max: number): string {
  return v.length <= max ? v : v.slice(0, max - 1).trimEnd() + "…";
}
