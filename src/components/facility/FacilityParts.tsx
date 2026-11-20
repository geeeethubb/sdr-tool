"use client";
/** Facility detail parts: DNC control, match contexts, history timeline, follow-ups, CRM record, Formic references. */
import Link from "next/link";
import { useId, useState } from "react";
import { CalendarClock, ChevronRight, ExternalLink, LoaderCircle, Lock, ShieldBan, ShieldOff, UserRound } from "lucide-react";
import type { ActivityView, FacilityDetail as FacilityDetailData, FollowUpView, MatchReasonView } from "@/lib/api-types";
import { CALL_OUTCOMES } from "@/lib/types";
import { CRM_LABEL, DNC_LABEL, FORMIC_REFERENCE_KIND_LABEL, MATCH_KIND_LABEL, RESULT_REVIEW_LABEL, fmtDateWithYear, leadReviewReason } from "@/lib/client/vocabulary";
import { api } from "@/lib/client/api";
import { Pill, ProvenanceBadge } from "@/components/ui";
import { GroupedEvidence } from "@/components/research/Evidence";
import { basisLabel } from "@/components/research/labels";
import { briefHref, searchHref } from "@/components/research/batchRows";
import { cellText } from "@/components/settings/importResolutions";
import { fmtDateTimeWithYear, orderMatchReasons } from "./facilityModel";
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
                <ShieldOff size={14} aria-hidden />
                Remove do-not-contact
              </button>
            </div>
          ) : (
            <div className="inline">
              <button type="button" className="btn btn-dark btn-sm" onClick={() => void submit(false)} disabled={busy}>
                {busy ? <LoaderCircle size={14} className="spin" aria-hidden /> : null}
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
            <ShieldBan size={14} aria-hidden />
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
            <button type="button" className="btn btn-dark btn-sm" onClick={() => void submit(true)} disabled={busy}>
              {busy ? <LoaderCircle size={14} className="spin" aria-hidden /> : null}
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

/** One search's reason for listing this facility: shared work step, reason, match type, review state, reference. */
export function MatchSummary({ m }: { m: MatchReasonView }) {
  const held = m.reviewStatus && m.reviewStatus !== "eligible" ? m.reviewStatus : null;
  // A held match leads with its identity problem (else its duplicate question), never a product claim.
  const heldWhy = held ? leadReviewReason(m.reviewReasons) : null;
  return (
    <div className={f.match} data-search={m.searchId}>
      {m.sharedWorkflow ? <p className={f.workflow}>{m.sharedWorkflow}</p> : null}
      {m.reason ? <p className={f.reasonText}>{m.reason}</p> : null}
      <p className={f.matchMeta}>
        <span className={f.kindChip}>{MATCH_KIND_LABEL[m.matchKind]}</span>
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
          <span className="strong">{RESULT_REVIEW_LABEL[held]}</span>
          {heldWhy ? ` · ${heldWhy.text}` : ""}
        </p>
      ) : null}
      {m.unconfirmed.length ? (
        <div className={f.qChips} role="group" aria-label="Unconfirmed">
          {m.unconfirmed.map((u) => (
            <span key={u} className={f.qChip}>
              {/\?\s*$/.test(u) ? u : `${u} ?`}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MatchEvidence({ m, now }: { m: MatchReasonView; now?: Date }) {
  if (!m.evidence.length) return null;
  return (
    <details className={f.subDisc}>
      <summary>
        <ChevronRight size={16} aria-hidden className={f.chevron} />
        Evidence for this match ({m.evidence.length})
      </summary>
      <div className={f.subDiscBody}>
        <GroupedEvidence evidence={m.evidence} now={now} />
      </div>
    </details>
  );
}

/**
 * "Why it's on your list": the match context of the search the rep came from (`from=search:<id>`) first, its
 * evidence one click away; every other search that lists this facility is folded under "Also matched in …".
 */
export function MatchReasons({ reasons, from, now }: { reasons: MatchReasonView[]; from?: string | null; now?: Date }) {
  const { primary, others } = orderMatchReasons(reasons, from);
  return (
    <section className={f.sec} aria-labelledby="match-h">
      <h2 id="match-h" className={f.secTitle}>
        Why it’s on your list
      </h2>
      {primary ? (
        <>
          <MatchSummary m={primary} />
          <MatchEvidence m={primary} now={now} />
        </>
      ) : (
        <p className="muted">Not listed in a saved search.</p>
      )}
      {others.length ? (
        <details className={f.subDisc}>
          <summary>
            <ChevronRight size={16} aria-hidden className={f.chevron} />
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
            <UserRound size={13} aria-hidden style={{ verticalAlign: -2 }} /> Ask for <span className="strong">{a.referral.askFor}</span>
            {a.referral.referrer ? ` · referred by ${a.referral.referrer}` : ""}
            {a.referral.reason ? ` · ${a.referral.reason}` : ""}
          </span>
        ) : null}
        {a.followUp ? (
          <span>
            <CalendarClock size={13} aria-hidden style={{ verticalAlign: -2 }} /> {fmtDateTimeWithYear(a.followUp.dueAt, a.followUp.dueTimezone)} · {a.followUp.action}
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
              <CalendarClock size={15} aria-hidden />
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
        <details style={{ marginTop: 8 }}>
          <summary className="small strong">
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
              <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="strong inline" style={{ gap: 4 }}>
                {r.title}
                <ExternalLink size={12} aria-hidden />
                <span className="sr-only">(opens in new tab)</span>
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
