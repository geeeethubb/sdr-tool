"use client";
/**
 * Review banner on the facility record. A record held for review (or shown as the same site as another record)
 * says why in words and offers the rep's decisions: Confirm, Reject, Use this name, Not the same site. Each one
 * POSTs /api/review-decisions; the decision always wins over the automatic rules, and the page then reloads.
 * Nothing is deleted: sources, notes, history and campaign membership stay.
 */
import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, Link2, LoaderCircle } from "lucide-react";
import type { ReviewDecisionRequest } from "@/lib/api-types";
import { FACILITY_REVIEW_LABEL, REVIEW_DECISION_LABEL, fmtDateWithYear } from "@/lib/client/vocabulary";
import { postReviewDecision } from "@/lib/client/api";
import { DECISION_DONE, relationLabel, reviewActions, type ReviewAction, type ReviewState } from "./facilityModel";
import f from "./facility.module.css";

/** One decision button; Reject (and any action with a `confirm` line) asks once more before sending. */
export function DecisionButton({
  action,
  onDone,
  primary,
}: {
  action: ReviewAction;
  onDone: (message: string, request: ReviewDecisionRequest) => void;
  primary?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await postReviewDecision(action.request);
      setAsking(false);
      onDone(DECISION_DONE[action.request.decision], action.request);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className={f.decision}>
      {!asking ? (
        <button
          type="button"
          className={`btn btn-sm ${primary ? "btn-dark" : ""}`}
          disabled={busy}
          onClick={() => (action.confirm ? setAsking(true) : void send())}
          data-decision={action.id}
        >
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden /> : null}
          {action.label}
          {action.context ? <span className="sr-only">{action.context}</span> : null}
        </button>
      ) : (
        <span className={f.decisionConfirm} role="group" aria-label={`${action.label}${action.context}`}>
          <span className="small">{action.confirm}</span>
          <button type="button" className="btn btn-sm btn-dark" disabled={busy} onClick={() => void send()}>
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden /> : null}
            {action.label}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setAsking(false)}>
            Cancel
          </button>
        </span>
      )}
      {error ? (
        <span className="error-text" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Shown when the record needs review or is linked to another record, and as a quieter note when an eligible record
 * has a possible duplicate. Renders nothing for a plain eligible record.
 */
export function ReviewBanner({
  facilityId,
  name,
  review,
  onDecided,
}: {
  facilityId: string;
  name: string;
  review: ReviewState;
  onDecided: (message: string, request: ReviewDecisionRequest) => void;
}) {
  const actions = reviewActions(facilityId, review);
  const held = review.status !== "eligible";
  const links = review.links.filter((l) => l.relation !== "distinct");
  if (!held && !links.length) return null;
  const title = held ? FACILITY_REVIEW_LABEL[review.status] : "Possible duplicate";
  return (
    <section className={`${f.review} ${held ? f.reviewHeld : ""}`} aria-labelledby="review-h" data-review={review.status}>
      <h2 id="review-h" className={f.reviewTitle}>
        <AlertTriangle size={18} aria-hidden />
        {title}
      </h2>
      {review.status === "needs_review" ? (
        <p className={f.reviewLead}>Held out of eligible counts, bulk adds and new calls in the queue until you decide. Sources, notes and history stay.</p>
      ) : review.status === "linked" ? (
        <p className={f.reviewLead}>Shown on the main record with both evidence trails. Nothing was merged or deleted.</p>
      ) : null}
      {review.reasons.length ? (
        <ul className={f.reviewReasons} aria-label="Why">
          {review.reasons.map((r) => (
            <li key={r.code + r.text} data-reason={r.code}>
              {r.text}
            </li>
          ))}
        </ul>
      ) : held ? (
        <p className="small">No reason was saved with this hold.</p>
      ) : null}
      {review.originalName && review.originalName !== name ? (
        <p className="small">
          Name on the source page: <span className="strong">“{review.originalName}”</span>
        </p>
      ) : null}
      {review.suggestedName ? (
        <p className="small">
          Suggested name: <span className="strong">{review.suggestedName}</span>
        </p>
      ) : null}
      {links.length ? (
        <ul className={f.reviewLinks} aria-label="Related records">
          {links.map((l) => (
            <li key={l.facilityId}>
              <Link2 size={14} aria-hidden />
              {relationLabel(l.relation)} <Link href={`/facilities/${encodeURIComponent(l.facilityId)}`}>{l.name}</Link>
              {l.isCanonical ? <span className="muted"> (main record)</span> : null}
              <span className="muted"> · {l.origin === "rep" ? "linked by a rep" : "found by the duplicate check"}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {actions.length ? (
        <div className={f.reviewActions} role="group" aria-label="Review decision">
          {actions.map((a, i) => (
            <DecisionButton key={a.id} action={a} onDone={onDecided} primary={i === 0 && a.id === "confirm"} />
          ))}
        </div>
      ) : null}
      {review.decisions.length ? (
        <p className="small muted">
          Rep decisions:{" "}
          {review.decisions.map((d, i) => (
            <span key={`${d.decision}-${d.decidedAt}`}>
              {i ? "; " : ""}
              {REVIEW_DECISION_LABEL[d.decision] ?? d.decision} {fmtDateWithYear(d.decidedAt) ?? ""}
              {d.note ? ` (${d.note})` : ""}
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}
