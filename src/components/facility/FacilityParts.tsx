"use client";
/** Facility detail parts: DNC control, match contexts, history timeline, follow-ups, CRM record, Formic references. */
import Link from "next/link";
import { useId, useState } from "react";
import { CalendarClock, ChevronRight, LoaderCircle, Lock, ShieldBan, ShieldOff, UserRound } from "lucide-react";
import type { ActivityView, FacilityDetail as FacilityDetailData, FollowUpView, MatchReasonView } from "@/lib/api-types";
import { CALL_OUTCOMES } from "@/lib/types";
import { CRM_LABEL, DNC_LABEL, FORMIC_REFERENCE_KIND_LABEL, MATCH_KIND_LABEL, RESULT_REVIEW_LABEL, fmtDateWithYear, leadReviewReason, removedFromSearchesLabel } from "@/lib/client/vocabulary";
import { api } from "@/lib/client/api";
import { Pill, ProvenanceBadge, Uncertain } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { GroupedEvidence } from "@/components/research/Evidence";
import { basisLabel } from "@/components/research/labels";
import { briefHref, searchHref } from "@/components/research/batchRows";
import { cellText } from "@/components/settings/importResolutions";
import { firstSentence, fmtDateTimeWithYear, splitMatchReasons } from "./facilityModel";
import { NotConfirmedLine } from "./NotConfirmedLine";
import f from "./facility.module.css";

const OUTCOME_LABEL = Object.fromEntries(CALL_OUTCOMES.map((o) => [o.value, o.label])) as Record<string, string>;

/* ------------------------------------------------------------------ */

export function DncControl({
  orgId,
  dnc,
  reason,
  onChanged,
}: {
  orgId: string | null;
  dnc: boolean;
  reason: string | null;
  onChanged: () => void;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (next: boolean) => {
    if (!orgId) return;
    setBusy(true);
    setError(null);
    try {
      await api<{ ok: true; orgId: string; dnc: boolean }>(`/api/organizations/${encodeURIComponent(orgId)}/dnc`, {
        method: "POST",
        json: next ? { dnc: true, reason: text.trim() || undefined } : { dnc: false },
      });
      setOpen(false);
      setText("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!orgId) return <p className="small muted">No organization linked, so do-not-contact can’t be set here.</p>;

  return (
    <div className="stack-sm">
      {dnc ? (
        <>
          <div className="inline">
            <Pill tone="bad" icon={ShieldBan}>
              {DNC_LABEL}
            </Pill>
            <span className="small muted">Suppressed in every campaign</span>
          </div>
          {reason ? <p className="small">{reason}</p> : null}
          {!open ? (
            <div>
              <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
                <ShieldOff size={ICON} aria-hidden />
                Remove do-not-contact
              </button>
            </div>
          ) : (
            <div className="inline">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void submit(false)} disabled={busy}>
                {busy ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
                Confirm remove
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </button>
            </div>
          )}
        </>
      ) : !open ? (
        <div>
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
            <ShieldBan size={ICON} aria-hidden />
            Mark do not contact
          </button>
        </div>
      ) : (
        <div className="stack-sm">
          <div className="field">
            <label htmlFor={`${uid}-why`}>Reason</label>
            <input id={`${uid}-why`} className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Asked not to be called" />
          </div>
          <div className="inline">
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void submit(true)} disabled={busy}>
              {busy ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
              Mark do not contact
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Match contexts                                                      */
/* ------------------------------------------------------------------ */

/** The reason minus its first sentence (the fit line at the top of the page already says it), or null. */
export function reasonBeyondFit(reason: string | null | undefined): string | null {
  const full = (reason ?? "").replace(/\s+/g, " ").trim();
  if (!full) return null;
  // Split at the first sentence end that is not an abbreviation ("707 W. Tower"): a period followed by a capital word.
  const m = /^(.+?[.!?])\s+(?=[A-Z][a-z])/.exec(full);
  if (!m || firstSentence(m[1]).length === 0) return null;
  const rest = full.slice(m[0].length).trim();
  return rest || null;
}

/**
 * One search's reason for listing this facility: shared work step, reason, match type, review state, reference.
 * `addsOnly` (the leading match when the fit line heads the page): the fit is shown once, so the shared work step and
 * the reason's first sentence are left out and only what adds information stays (B19).
 */
export function MatchSummary({ m, addsOnly }: { m: MatchReasonView; addsOnly?: boolean }) {
  const held = m.reviewStatus && m.reviewStatus !== "eligible" ? m.reviewStatus : null;
  // A held match leads with its identity problem (else its duplicate question), never a product claim.
  const heldWhy = held ? leadReviewReason(m.reviewReasons) : null;
  const compact = !!addsOnly && !held;
  const reason = compact ? reasonBeyondFit(m.reason) : m.reason;
  return (
    <div className={f.match} data-search={m.searchId}>
      {m.sharedWorkflow && !compact ? <p className={f.workflow}>{m.sharedWorkflow}</p> : null}
      {reason ? <p className={f.reasonText}>{reason}</p> : null}
      <p className={f.matchMeta}>
        <span className="tag" data-field="match-kind">
          {MATCH_KIND_LABEL[m.matchKind]}
        </span>
        <span>
          In <Link href={searchHref(m.searchId)}>{m.searchName}</Link>
        </span>
        {m.referenceOrgName ? (
          <span>
            Reference: {m.referenceBriefId ? <Link href={briefHref(m.referenceBriefId)}>{m.referenceOrgName} brief</Link> : m.referenceOrgName}
          </span>
        ) : null}
        <ProvenanceBadge provenance={m.provenance} />
      </p>
      {held ? (
        <p className={f.heldLine} data-review={held}>
          {/* Amber uncertainty always with its words (V10). */}
          <Uncertain>
            <span className="strong">{RESULT_REVIEW_LABEL[held]}</span>
            {heldWhy ? ` · ${heldWhy.text}` : ""}
          </Uncertain>
        </p>
      ) : null}
      {/* One amber "Not confirmed: …" line in its named group, as on the match row, the brief and Calls (V10). */}
      <NotConfirmedLine items={m.unconfirmed} className={f.unconfirmedLine} field="unconfirmed" />
    </div>
  );
}

function MatchEvidence({ m, now }: { m: MatchReasonView; now?: Date }) {
  if (!m.evidence.length) return null;
  return (
    <details className={f.subDisc}>
      <summary>
        <ChevronRight size={ICON} aria-hidden className={f.chevron} />
        Evidence for this match ({m.evidence.length})
      </summary>
      <div className={f.subDiscBody}>
        <GroupedEvidence evidence={m.evidence} now={now} anchors={false} />
      </div>
    </details>
  );
}

/**
 * "Why it's on your list": the match context of the search the rep came from (`from=search:<id>`, else the first
 * eligible one) first, its evidence one click away; every other search that lists this facility is folded under "Also
 * matched in …"; searches whose validation removed it are named apart and never counted as matches (B24).
 * `fitShown`: the page leads with the fit line, so the leading match shows only what adds information (B19).
 */
export function MatchReasons({ reasons, from, now, fitShown }: { reasons: MatchReasonView[]; from?: string | null; now?: Date; fitShown?: boolean }) {
  const { primary, others, removed } = splitMatchReasons(reasons, from);
  return (
    <section className={f.sec} aria-labelledby="match-h">
      <h2 id="match-h" className={f.secTitle}>
        Why it’s on your list
      </h2>
      {primary ? (
        <>
          <MatchSummary m={primary} addsOnly={fitShown} />
          <MatchEvidence m={primary} now={now} />
        </>
      ) : (
        <p className="muted">Not listed in a saved search.</p>
      )}
      {others.length ? (
        <details className={f.subDisc}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={f.chevron} />
            Also matched in {others.length} other {others.length === 1 ? "search" : "searches"}
          </summary>
          <div className={f.subDiscBody}>
            {others.map((m) => (
              <div key={m.searchId} className={f.otherMatch}>
                <MatchSummary m={m} />
                <MatchEvidence m={m} now={now} />
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {removed.length ? (
        <p className={f.removedLine} data-field="removed-from-searches">
          {removedFromSearchesLabel(removed.length)}:{" "}
          {removed.map((m, i) => (
            <span key={m.searchId}>
              {i ? ", " : ""}
              <Link href={`${searchHref(m.searchId)}#removed-by-validation`}>{m.searchName}</Link>
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */

function ActivityItem({ a, timeZone }: { a: ActivityView; timeZone?: string }) {
  return (
    <li className={f.event}>
      <div className={f.eventHead}>
        <span className="strong">{OUTCOME_LABEL[a.outcome] ?? a.outcome}</span>
        <time className="small muted" dateTime={a.occurredAt}>
          {fmtDateTimeWithYear(a.occurredAt, timeZone)}
        </time>
        {a.campaignName ? <span className="small muted">{a.campaignName}</span> : null}
      </div>
      <div className={f.eventBody}>
        {a.contactLabel || a.dialedNumber ? (
          <span>
            {[a.contactLabel, a.dialedNumber].filter(Boolean).join(" · ")}
            {a.answeredBy ? ` · answered by ${a.answeredBy}` : ""}
          </span>
        ) : a.answeredBy ? (
          <span>Answered by {a.answeredBy}</span>
        ) : null}
        {a.referral ? (
          <span>
            <UserRound size={ICON} aria-hidden style={{ verticalAlign: -3 }} /> Ask for <span className="strong">{a.referral.askFor}</span>
            {a.referral.referrer ? ` · referred by ${a.referral.referrer}` : ""}
            {a.referral.reason ? ` · ${a.referral.reason}` : ""}
          </span>
        ) : null}
        {a.followUp ? (
          <span>
            <CalendarClock size={ICON} aria-hidden style={{ verticalAlign: -3 }} /> {fmtDateTimeWithYear(a.followUp.dueAt, a.followUp.dueTimezone)} · {a.followUp.action}
          </span>
        ) : null}
        {a.wrongPerson ? <span>Wrong person: pairing retired</span> : null}
        {a.numberDisconnected ? <span>Number disconnected: retired for everyone</span> : null}
        {a.learned ? <span>Learned: {a.learned}</span> : null}
        {a.notes ? <span>{a.notes}</span> : null}
        {a.handoffId ? (
          <span>
            <Link href="/handoffs">Open handoff</Link>
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** Times show in the facility's own zone (matching callback times), e.g. "Wed, Nov 18, 10:00 AM PST". */
export function HistoryTimeline({ history, timeZone }: { history: ActivityView[]; timeZone?: string }) {
  return (
    <section className={f.sec} aria-labelledby="history-h">
      <div className={f.secHead}>
        <h2 id="history-h" className={f.secTitle}>
          History
        </h2>
        <span className="small muted tnum">{history.length}</span>
      </div>
      <ol className={f.timeline}>
        {history.map((a) => (
          <ActivityItem key={a.id} a={a} timeZone={timeZone} />
        ))}
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------------ */

export function FollowUps({ followUps }: { followUps: FollowUpView[] }) {
  const sorted = [...followUps].sort((a, b) => (a.status === b.status ? a.dueAt.localeCompare(b.dueAt) : a.status === "open" ? -1 : 1));
  return (
    <section className={f.sec} aria-labelledby="fu-h">
      <div className={f.secHead}>
        <h2 id="fu-h" className={f.secTitle}>
          Follow-ups
        </h2>
      </div>
      <ul className={f.list}>
        {sorted.map((fu) => (
          <li key={fu.id} className={f.listItem}>
            <div className="inline">
              <CalendarClock size={ICON} aria-hidden />
              <span className="strong tnum">{fmtDateTimeWithYear(fu.dueAt, fu.dueTimezone)}</span>
              {fu.status === "open" && fu.isDue ? <Pill tone="accent">Due</Pill> : null}
              {fu.status === "done" ? <Pill tone="ok">Done</Pill> : null}
              {fu.status === "cancelled" ? <Pill tone="neutral">Cancelled</Pill> : null}
              {fu.windowNote ? <span className="small muted">{fu.windowNote}</span> : null}
            </div>
            <p className="small" style={{ marginTop: 4 }}>
              {fu.action}
              {fu.contactLabel ? <span className="muted"> · {fu.contactLabel}</span> : null}
              {fu.referrer ? <span className="muted"> · referred by {fu.referrer}</span> : null}
              {fu.attempts ? <span className="muted tnum"> · {fu.attempts} attempt{fu.attempts === 1 ? "" : "s"}</span> : null}
            </p>
            {fu.priorNotes ? <p className="small muted">{fu.priorNotes}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */

/** CRM status for the facility's account, with imported rows (rep use only). Content only: the caller titles it. */
export function CrmBlock({ crm }: { crm: FacilityDetailData["crm"] }) {
  const status = crm.rows.length === 0 && crm.status === "unknown" ? "unknown" : crm.status;
  return (
    <div className="stack-sm">
      <div className="inline">
        <Pill tone={status === "customer" ? "info" : status === "prospect" ? "neutral" : "outline"}>{CRM_LABEL[status]}</Pill>
        {crm.owner ? <span className="small">Owner: {crm.owner}</span> : null}
      </div>
      {crm.rows.length ? (
        <details className={f.subDisc}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={f.chevron} />
            {crm.rows.length} imported row{crm.rows.length === 1 ? "" : "s"} · Rep use only
          </summary>
          {crm.rows.map((row) => (
            <div key={row.importRowId} className={f.rawRow}>
              <p className="small muted">{row.tab.replace(/_/g, " ")}</p>
              <table>
                <tbody>
                  {Object.entries(row.raw)
                    .filter(([, v]) => v != null && cellText(v).trim() !== "")
                    .map(([k, v]) => (
                      <tr key={k}>
                        <th scope="row">{k}</th>
                        <td>{cellText(v)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ))}
        </details>
      ) : (
        <p className="small muted">No imported CRM rows for this account.</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

/** Formic references for this facility. Content only: the caller titles it. */
export function FormicRefs({ refs }: { refs: FacilityDetailData["formicReferences"] }) {
  return (
    <ul className={f.list}>
      {refs.map((r) => (
        <li key={r.id} className={f.listItem}>
          <div className="inline">
            {r.url ? (
              <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="strong">
                {r.title}
                <span className="sr-only"> (opens in new tab)</span>
              </a>
            ) : (
              <span className="strong">{r.title}</span>
            )}
            <Pill tone="outline">{FORMIC_REFERENCE_KIND_LABEL[r.kind]}</Pill>
            {r.internalOnly ? (
              <Pill tone="warn" icon={Lock}>
                Rep use only
              </Pill>
            ) : null}
            {r.basis === "to_investigate" ? <Pill tone="warn">{basisLabel(r.basis)}</Pill> : <span className="small muted">{basisLabel(r.basis)}</span>}
          </div>
          {r.task || r.limits ? (
            <dl className={f.kv} style={{ marginTop: 4 }}>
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
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A day with its year ("Nov 18, 2026"), or "Date unknown". */
export function fmtDay(iso: string | null): string {
  return fmtDateWithYear(iso) ?? "Date unknown";
}
