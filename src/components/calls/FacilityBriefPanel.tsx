"use client";
/**
 * The selected facility, arranged for the call in reading order: who and why (name, place, local time, territory,
 * the one reason it is up now), a due callback, who to ask for, the number with Call / Copy number and its route
 * type + basis, one speakable opener, the prior note, then Log outcome. Sources and older activity load on demand.
 * Opening the dialer or copying the number is logged as a dial, not an attempt: an attempt counts once an outcome
 * is saved. Labels come from src/lib/client/vocabulary.ts. Internal to the Calls workbench.
 */
import Link from "next/link";
import { useCallback, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowLeft,
  Building2,
  CalendarClock,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FlaskConical,
  Mail,
  Map as MapIcon,
  MapPin,
  Phone,
  PhoneOff,
  RotateCcw,
  SkipForward,
  SquareArrowOutUpRight,
  StepForward,
  UserPlus,
} from "lucide-react";
import type { ActivityView, FacilityDetail, QueueItem, QueueRoute, SaveCallResponse } from "@/lib/api-types";
import { api } from "@/lib/client/api";
import { fmtShortDate, operatorIfDistinct, plural } from "@/lib/client/format";
import { CRM_LABEL, PROVENANCE_LABEL, ROUTE_TYPE_HELP, ROUTE_TYPE_LABEL, territoryText } from "@/lib/client/vocabulary";
import { EvidenceBadge, ErrorNotice, Pill, ProvenanceBadge, SourceLink, Spinner } from "@/components/ui";
import { guideHref } from "@/components/workflow/guideNav";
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

  const context = (
    <div className={s.context}>
      {p.onBack ? (
        <div className={s.backBar}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onBack}>
            <ArrowLeft size={16} aria-hidden /> Queue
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
            <Pill tone="ok" icon={CircleCheck}>
              Logged
            </Pill>
          ) : null}
          {skipped ? (
            <Pill tone="neutral" icon={SkipForward}>
              Skipped
            </Pill>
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
              <Building2 size={13} aria-hidden />
              {item.operatorName}
            </span>
          ) : null}
          {place ? (
            <span>
              <MapPin size={13} aria-hidden />
              {place}
            </span>
          ) : null}
          <span>
            <Clock size={13} aria-hidden />
            <LocalClock timeZone={item.timezone} label="Site time" showLabel />
          </span>
          <span>
            <MapIcon size={13} aria-hidden />
            {territoryText(item.territoryStatus)}
          </span>
        </p>
        {!due ? (
          <p className={s.why}>
            <span className="sr-only">Why now: </span>
            {item.reason}
          </p>
        ) : null}
      </div>

      {due ? (
        <div className={s.banner} role="note" aria-label="Callback due">
          <p className={s.bannerTitle}>
            <CalendarClock size={16} aria-hidden />
            Callback due · <time dateTime={due.dueAt}>{fmtCallbackWhen(due.dueAt, due.dueTimezone, now)}</time>
            {due.windowNote ? <span className="muted">· {due.windowNote}</span> : null}
            {overdue ? <span className="muted">· {overdue}</span> : null}
          </p>
          <p>{item.reason}</p>
          {referrer ? <p className="small muted">Referred by {referrer}</p> : null}
          {due.priorNotes ? <p className="quote">{due.priorNotes}</p> : null}
          {due.attempts > 0 ? <p className="small muted tnum">{plural(due.attempts, "earlier try", "earlier tries")}</p> : null}
        </div>
      ) : null}

      <div className={s.fields}>
        <span className={s.flabel}>{route?.routeType === "direct_line" && item.contact.name ? "Contact" : "Ask for"}</span>
        <div className={s.fvalue}>
          <p className={s.who}>
            {who.primary}
            {who.secondary ? <span className={s.whoSub}> · {who.secondary}</span> : null}
            {!who.known ? <span className={s.whoSub}> · role unknown</span> : null}
          </p>
          {item.referral && !due ? (
            <p className={s.subline}>
              <UserPlus size={13} aria-hidden />
              Referred by {item.referral.referrer ?? "?"}
              <span className="tnum">· {fmtShortDate(item.referral.at)}</span>
            </p>
          ) : null}
        </div>
      </div>

      <div className={s.dialBlock}>
        {phone && tel ? (
          <>
            <div className={s.dial}>
              <span className={s.number}>
                {phone.display}
                {phone.extension ? <span className={s.ext}>ext. {phone.extension}</span> : null}
              </span>
              <div className={s.dialBtns}>
                <a href={tel} className={`btn btn-lg ${primary === "call" ? "btn-primary" : ""}`} onClick={onCall}>
                  <Phone size={17} aria-hidden /> Call
                </a>
                <button type="button" className="btn btn-lg" onClick={() => void onCopy()}>
                  <Copy size={16} aria-hidden /> Copy number
                </button>
              </div>
            </div>
            <RouteMeta route={route!} />
            {dialed ? (
              <p className={s.dialNote} data-dialed={dialed}>
                Logged as a dial, not an attempt. Save an outcome to count the attempt.
              </p>
            ) : null}
          </>
        ) : (
          <div className="notice notice-warn">
            <PhoneOff size={16} aria-hidden style={{ flex: "none", marginTop: 2 }} />
            <span>
              No callable number. <Link href={`/facilities/${item.facilityId}`}>Add one on the facility page</Link>
            </span>
          </div>
        )}
        {item.fallbackRoute ? <Fallback route={item.fallbackRoute} /> : null}
      </div>

      <div className={s.fields}>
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
            <p className={`${s.opener} ${s.openerSmall}`}>{item.voicemail}</p>
          ) : (
            <p className={s.opener}>{item.opener}</p>
          )}
        </div>

        <span className={s.flabel}>Last</span>
        <p className={`${s.fvalue} ${s.lastTouch}`}>
          {item.lastTouch ? (
            <>
              <strong>{outcomeLabel(item.lastTouch.outcome)}</strong>
              <span className="tnum">
                {" "}
                · {lastAt.date}
                {lastAt.age ? ` (${lastAt.age})` : null}
              </span>
              {item.lastTouch.campaignName ? <> · {item.lastTouch.campaignName}</> : null}
              {item.lastTouch.notes ? <> — {truncateText(item.lastTouch.notes, 160)}</> : null}
            </>
          ) : (
            "No calls yet"
          )}
        </p>
      </div>

      {done && p.onNext ? (
        <div className={s.stateNote}>
          <CircleCheck size={16} aria-hidden />
          Logged in this block{item.lastTouch ? ` · ${outcomeLabel(item.lastTouch.outcome)}` : ""}
        </div>
      ) : null}

      <div className={s.actions}>
        {primary === "next" ? (
          <button type="button" className="btn btn-primary btn-lg" onClick={p.onNext!}>
            <StepForward size={17} aria-hidden /> Next call
          </button>
        ) : null}
        {!formOpen ? (
          <button type="button" className={`btn ${primary === "log" ? "btn-primary btn-lg" : ""}`} onClick={() => p.onOpenForm(true)}>
            <FileText size={16} aria-hidden /> Log outcome
          </button>
        ) : null}
        {item.blockState === "pending" ? (
          <button type="button" className="btn btn-ghost" onClick={p.onSkip} disabled={p.busy || !p.blockId}>
            <SkipForward size={16} aria-hidden /> Skip
          </button>
        ) : null}
        {skipped ? (
          <button type="button" className="btn btn-ghost" onClick={p.onUndoSkip} disabled={p.busy || !p.blockId}>
            <RotateCcw size={16} aria-hidden /> Return to queue
          </button>
        ) : null}
        <span className={s.links}>
          {item.briefId ? (
            <Link href={`/research/briefs/${item.briefId}`}>
              <FileText size={14} aria-hidden /> Open brief
            </Link>
          ) : null}
          <Link href={`/facilities/${item.facilityId}`}>
            <SquareArrowOutUpRight size={14} aria-hidden /> Facility
          </Link>
          {/* Operating guide chapter; ?from brings the rep back to this queue and this call. */}
          <Link href={guideHref("call-and-log", p.helpFrom)}>
            <CircleHelp size={14} aria-hidden /> How to log a call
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
            <ChevronRight size={15} aria-hidden className={s.chev} />
            Sources
          </summary>
          <div className={s.disclosureBody}>
            <Sources item={item} detail={detail} loading={detailLoading} error={detailError} onRetry={() => void loadDetail()} />
          </div>
        </details>
        <details className={s.disclosure} onToggle={(e) => (e.currentTarget.open ? ensureDetail() : undefined)}>
          <summary>
            <ChevronRight size={15} aria-hidden className={s.chev} />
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
 * Route type, basis (where the number came from) and its dates with their kind, in the brief's and match rows' words,
 * e.g. "Company line · Company number (site footer) · Published · Page date unknown · Retrieved Nov 18, 2026 ·
 * firebrandbread.com". A retrieval date never reads as a publication date.
 */
function RouteMeta({ route }: { route: QueueRoute }) {
  const typeLabel = ROUTE_TYPE_LABEL[route.routeType] ?? route.routeType;
  // General numbers say what to do with them: ask to be routed to the site.
  const help = route.routeType === "company_line" || route.routeType === "corporate_office" ? ROUTE_TYPE_HELP[route.routeType] : null;
  return (
    <p className={s.routeMeta}>
      <Pill tone="outline" icon={route.routeType === "referral" ? UserPlus : Phone}>
        {typeLabel}
      </Pill>
      {route.label && route.label !== typeLabel ? <span>{route.label}</span> : null}
      <span className="tnum">{routeDatesLine(route)}</span>
      {route.sourceUrl && /^https?:\/\//.test(route.sourceUrl) ? (
        <a href={route.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">
          {hostOf(route.sourceUrl)}
          <ExternalLink size={12} aria-hidden />
          <span className="sr-only">(opens in new tab)</span>
        </a>
      ) : null}
      {route.provenance === "fixture" ? <ProvenanceBadge provenance={route.provenance} /> : null}
      {help ? <span className={s.routeHelp}>{help}</span> : null}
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
        <Mail size={12} aria-hidden style={{ verticalAlign: "-1px" }} /> {route.email}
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

function Sources({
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
  return (
    <>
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
              {m.unconfirmed.length ? <span className="small muted">Unconfirmed: {m.unconfirmed.map((u) => (u.endsWith("?") ? u : `${u}?`)).join(" · ")}</span> : null}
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
                <CalendarClock size={14} aria-hidden />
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
          <UserPlus size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> Ask for {a.referral.askFor}
          {a.referral.referrer ? ` · from ${a.referral.referrer}` : ""}
        </span>
      ) : null}
      {a.followUp ? (
        <span className="tnum">
          <CalendarClock size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> Callback {fmtCallbackWhen(a.followUp.dueAt, a.followUp.dueTimezone, now)} ·{" "}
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
