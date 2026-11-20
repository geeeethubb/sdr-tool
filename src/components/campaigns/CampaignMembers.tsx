"use client";
/**
 * Campaign members as facility rows with reorder (up / down) and remove (two-step confirm). Each row shows the
 * call readiness in words: Do not contact, the callable number, or Needs a number; plus Needs review (with the
 * reason) for a site still held for review, and the linked canonical record for a duplicate.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Ban, BadgeCheck, CalendarClock, CircleHelp, FlaskConical, Link2, Phone, Trash2 } from "lucide-react";
import type { CampaignMemberView, CampaignView, UpdateMembersRequest } from "@/lib/api-types";
import { FACILITY_TYPE_LABEL } from "@/lib/types";
import { api } from "@/lib/client/api";
import { fmtShortDate } from "@/lib/client/format";
import { CRM_LABEL, DNC_LABEL, FACILITY_REVIEW_LABEL, LEAD_LABEL, NEEDS_NUMBER_LABEL, PROVENANCE_LABEL, leadReviewReason } from "@/lib/client/vocabulary";
import { EmptyState, ErrorNotice, Pill, useToast } from "@/components/ui";
import { moveInOrder, outcomeLabel, placeLabel } from "@/components/calls/queue";
import { fmtCallbackWhen } from "@/components/calls/outcome";
import { ADD_FROM_RESEARCH, memberReadiness } from "./messages";
import s from "./campaigns.module.css";

export function CampaignMembers({ campaign, onChange, now = new Date() }: { campaign: CampaignView; onChange: (v: CampaignView) => void; now?: Date }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ msg: string; retry: () => void } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [toast, notify] = useToast();
  const listRef = useRef<HTMLOListElement>(null);

  const members = campaign.members.slice().sort((a, b) => a.position - b.position);
  const ids = members.map((m) => m.facility.id);

  // Keep / the timeout swap the focused confirm buttons back to the trash button: focus it once it is back,
  // instead of losing focus to <body>.
  const refocusRemove = useRef<string | null>(null);
  useEffect(() => {
    const fid = refocusRemove.current;
    if (confirmId || !fid) return;
    refocusRemove.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-member="${CSS.escape(fid)}"] [data-remove]`)?.focus();
  }, [confirmId]);

  useEffect(() => {
    if (!confirmId) return;
    const t = setTimeout(() => {
      const row = listRef.current?.querySelector(`[data-member="${CSS.escape(confirmId)}"]`);
      if (row?.contains(document.activeElement)) refocusRemove.current = confirmId;
      setConfirmId(null);
    }, 6000);
    return () => clearTimeout(t);
  }, [confirmId]);

  const patch = async (body: UpdateMembersRequest, after?: (v: CampaignView) => void) => {
    setBusy(true);
    setError(null);
    try {
      const v = await api<CampaignView>(`/api/campaigns/${encodeURIComponent(campaign.id)}/members`, { method: "PATCH", json: body });
      onChange(v);
      after?.(v);
    } catch (e) {
      setError({ msg: e instanceof Error ? e.message : String(e), retry: () => void patch(body, after) });
    } finally {
      setBusy(false);
    }
  };

  const move = (m: CampaignMemberView, delta: number) => {
    const order = moveInOrder(ids, m.facility.id, delta);
    if (!order) return;
    void patch({ order }, () => {
      requestAnimationFrame(() => {
        const btn = listRef.current?.querySelector<HTMLButtonElement>(`[data-member="${CSS.escape(m.facility.id)}"] [data-move="${delta < 0 ? "up" : "down"}"]`);
        if (btn && !btn.disabled) btn.focus();
        else listRef.current?.querySelector<HTMLElement>(`[data-member="${CSS.escape(m.facility.id)}"] a`)?.focus();
      });
    });
  };

  const remove = (m: CampaignMemberView) => {
    setConfirmId(null);
    void patch({ remove: [m.facility.id] }, () => notify(`Removed ${m.facility.name}`));
  };

  // The empty campaign's one next action, under the label the operating guide names (the header link is hidden then).
  if (!members.length) {
    return (
      <EmptyState
        action={
          <Link href="/research" className="btn">
            {ADD_FROM_RESEARCH}
          </Link>
        }
      >
        No facilities in this campaign
      </EmptyState>
    );
  }

  return (
    <>
      {error ? <ErrorNotice error={error.msg} onRetry={error.retry} /> : null}
      <ol className={s.mlist} ref={listRef} aria-label="Members" aria-busy={busy || undefined}>
        {members.map((m, i) => {
          const f = m.facility;
          const place = placeLabel(f.city, f.state);
          const ready = memberReadiness(f);
          // A duplicate hold reads its duplicate reason; an identity hold its identity problem (never a product claim).
          const heldWhy = leadReviewReason(f.reviewReasons);
          return (
            <li key={m.id} className={s.mrow} data-member={f.id}>
              <span className={s.mpos} aria-hidden>
                {i + 1}
              </span>
              <div className={s.mmain}>
                <Link href={`/facilities/${f.id}`} className={s.mname}>
                  {f.name}
                </Link>
                <span className={s.msub}>
                  {[f.operatorName && f.operatorName !== f.name ? f.operatorName : null, place || null, FACILITY_TYPE_LABEL[f.facilityType]].filter(Boolean).join(" · ")}
                </span>
                <span className={s.mstatus}>
                  {f.reviewStatus === "needs_review" ? (
                    <Pill tone="warn" icon={CircleHelp}>
                      {FACILITY_REVIEW_LABEL.needs_review}
                    </Pill>
                  ) : null}
                  {f.reviewStatus === "needs_review" && heldWhy ? <span className={s.mreason}>{heldWhy.text}</span> : null}
                  {f.reviewStatus === "linked" && f.linkedTo ? (
                    <span>
                      <Link2 size={13} aria-hidden />
                      {FACILITY_REVIEW_LABEL.linked}:{" "}
                      <Link href={`/facilities/${f.linkedTo.facilityId}`}>{f.linkedTo.name}</Link>
                    </span>
                  ) : null}
                  {/* Call readiness: a held or linked site shows its review state above, never a callable number. */}
                  {ready === "dnc" ? (
                    <Pill tone="bad" icon={Ban}>
                      {DNC_LABEL}
                    </Pill>
                  ) : ready === "callable" && f.bestPhone ? (
                    <Pill tone="outline" icon={Phone}>
                      <span className="tnum">{f.bestPhone.display}</span>
                    </Pill>
                  ) : ready === "needs_number" ? (
                    <Pill tone="warn" icon={CircleHelp}>
                      {NEEDS_NUMBER_LABEL}
                    </Pill>
                  ) : null}
                  {f.crmStatus === "customer" ? (
                    <Pill tone="info" icon={BadgeCheck}>
                      {CRM_LABEL.customer}
                      {f.accountOwner ? ` · ${f.accountOwner}` : ""}
                    </Pill>
                  ) : null}
                  {f.leadStatus === "meeting_booked" ? <Pill tone="ok">{LEAD_LABEL.meeting_booked}</Pill> : null}
                  {f.leadStatus === "disqualified" ? <Pill>{LEAD_LABEL.disqualified}</Pill> : null}
                  {f.provenance === "fixture" ? (
                    <Pill tone="warn" icon={FlaskConical}>
                      {PROVENANCE_LABEL.fixture}
                    </Pill>
                  ) : null}
                  {m.openFollowUp ? (
                    <span>
                      <CalendarClock size={13} aria-hidden />
                      Callback {fmtCallbackWhen(m.openFollowUp.dueAt, m.openFollowUp.dueTimezone, now)}
                    </span>
                  ) : null}
                  {m.lastTouch ? (
                    <span>
                      {outcomeLabel(m.lastTouch.outcome)} · {fmtShortDate(m.lastTouch.at)}
                    </span>
                  ) : (
                    <span className="faint">No calls yet</span>
                  )}
                  {m.addedFromSearch ? <span className="faint">From {m.addedFromSearch.name}</span> : null}
                </span>
              </div>
              <div className={s.mactions}>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  aria-label={`Move ${f.name} up`}
                  title="Move up"
                  data-move="up"
                  disabled={busy || i === 0}
                  onClick={() => move(m, -1)}
                >
                  <ArrowUp size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  aria-label={`Move ${f.name} down`}
                  title="Move down"
                  data-move="down"
                  disabled={busy || i === members.length - 1}
                  onClick={() => move(m, 1)}
                >
                  <ArrowDown size={16} aria-hidden />
                </button>
                {confirmId === f.id ? (
                  <span className={s.confirm}>
                    <button type="button" className={`btn btn-sm ${s.danger}`} disabled={busy} onClick={() => remove(m)} autoFocus>
                      Remove
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        refocusRemove.current = f.id;
                        setConfirmId(null);
                      }}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={`Remove ${f.name} from campaign`}
                    title="Remove"
                    data-remove=""
                    disabled={busy}
                    onClick={() => setConfirmId(f.id)}
                  >
                    <Trash2 size={16} aria-hidden />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {toast}
    </>
  );
}
