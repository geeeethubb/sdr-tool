"use client";
/**
 * The reference-company rows: Reference company | Company brief | Matches.
 * A finished cell is an action link ("Open brief", "View 2 eligible", "Review 3 held", "0 matches") with the line
 * beneath it ("2 need review" → the held list, "Edit this search", "0 eligible"), and its provenance unless the section
 * states one shared line for every cell; an unfinished cell shows icon + short state (Queued, Setup needed …). Failed
 * runs offer Retry on that run only. Link names are the visible text plus the company (sr-only), so the accessible name
 * always contains what is on screen. Text links carry no leading icon or trailing chevron (one cue per action).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { LoaderCircle, RotateCcw } from "lucide-react";
import { MATCHES_COLUMN } from "@/lib/client/vocabulary";
import { InlineDisclosure } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import type { CellState, ResearchRow } from "./batchRows";
import { StateIcon } from "./StateIcon";
import s from "./research.module.css";

/** Reasons that explain a dead end are shown inline; the rest sit behind "Why". */
const INLINE_REASON = new Set(["blocked", "waiting"]);

export function StateCell({
  cell,
  context,
  onRetry,
  retrying,
  field,
}: {
  cell: CellState;
  /** Accessible context, e.g. "<company> company brief". */
  context: string;
  onRetry?: (runId: string) => void;
  retrying?: boolean;
  /** data-field of the action link and its secondary link ("match" → data-field="match-action" / "match-secondary"). */
  field?: "match" | "brief";
}) {
  const retryButton = (small: boolean) =>
    cell.retryRunId && onRetry ? (
      <button
        type="button"
        className={`btn btn-sm ${small ? `btn-ghost ${s.retryGhost}` : ""}`}
        onClick={() => onRetry(cell.retryRunId!)}
        disabled={retrying}
        aria-label={`Retry ${context}`}
      >
        {retrying ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <RotateCcw size={ICON} aria-hidden />}
        {retrying ? "Retrying" : "Retry"}
      </button>
    ) : null;

  // A failed run's state *is* its action: the cell shows the Retry button itself.
  const failed = cell.icon === "retry";
  const action = cell.href && cell.actionLabel ? cell.actionLabel : null;
  let main: ReactNode;
  if (failed && cell.retryRunId && onRetry) {
    main = retryButton(false);
  } else if (action) {
    // Finished result: the visible text is the action (an underlined link, no icon); the lines beneath follow.
    main = (
      <Link href={cell.href!} className={`${s.state} ${s.stateAction}`} data-field={field ? `${field}-action` : undefined}>
        <span className={s.stateLabel}>
          {action}
          <span className="sr-only"> — {context}</span>
        </span>
      </Link>
    );
  } else if (cell.href) {
    main = (
      <Link href={cell.href} className={`${s.state} ${s.stateLink}`}>
        <span className={s.stateText}>
          <span className={s.stateLabel}>
            <span className="sr-only">{context}: </span>
            {cell.label}
          </span>
          {cell.detail ? <span className={s.stateDetail}>{cell.detail}</span> : null}
        </span>
      </Link>
    );
  } else {
    main = (
      <span className={s.state} aria-busy={cell.busy || undefined}>
        <StateIcon icon={cell.icon} tone={cell.tone} />
        <span className={s.stateText}>
          <span className={s.stateLabel}>
            <span className="sr-only">{context}: </span>
            {cell.label}
          </span>
          {cell.detail ? <span className={s.stateDetail}>{cell.detail}</span> : null}
        </span>
      </span>
    );
  }

  const beneath = action ? [cell.beneath, cell.counts].filter(Boolean).join(" · ") : null;
  const hasMeta = action && (beneath || cell.secondary || cell.provenance || cell.detail);
  return (
    <div className={s.cell}>
      {main}
      {hasMeta ? (
        <div className={s.cellMeta}>
          {cell.secondary ? (
            <Link href={cell.secondary.href} className={s.secondaryLink} data-field={field ? `${field}-secondary` : undefined}>
              {cell.secondary.label}
              <span className="sr-only"> — {context}</span>
            </Link>
          ) : null}
          {beneath ? <span className={s.cellCounts}>{beneath}</span> : null}
          {cell.provenance ? <span className={s.stateDetail}>{cell.provenance}</span> : null}
          {cell.detail ? <span className={s.stateDetail}>{cell.detail}</span> : null}
        </div>
      ) : null}
      {!action && cell.counts ? <span className={s.cellCounts}>{cell.counts}</span> : null}
      {!action && cell.provenance ? <span className={s.stateDetail}>{cell.provenance}</span> : null}
      {cell.reason ? (
        INLINE_REASON.has(cell.icon) ? (
          <p className={s.reason}>{cell.reason}</p>
        ) : (
          <InlineDisclosure summary="Why" className={s.why}>
            <p className={s.reason}>{cell.reason}</p>
          </InlineDisclosure>
        )
      ) : null}
      {!failed ? retryButton(true) : null}
      {cell.saved ? (
        <Link href={cell.saved.href} className={s.savedLink}>
          {cell.saved.label}
        </Link>
      ) : null}
    </div>
  );
}

export function BatchTable({
  rows,
  onRetry,
  retrying,
}: {
  rows: ResearchRow[];
  onRetry: (runId: string) => void;
  retrying: Set<string>;
}) {
  return (
    <table className={s.batch}>
      <caption className="sr-only">Reference companies: company brief and matches</caption>
      <thead>
        <tr>
          <th scope="col">Reference company</th>
          <th scope="col">Company brief</th>
          <th scope="col">{MATCHES_COLUMN}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.company.id}>
            <th scope="row" className={s.rowHead}>
              <span className={s.companyName}>{row.name}</span>
              {row.place ? <span className={s.companyPlace}>{row.place}</span> : null}
            </th>
            <td>
              <StateCell
                cell={row.brief}
                context={`${row.name} company brief`}
                onRetry={onRetry}
                retrying={!!row.brief.retryRunId && retrying.has(row.brief.retryRunId)}
                field="brief"
              />
            </td>
            <td>
              <StateCell
                cell={row.matches}
                context={`${row.name} matches`}
                onRetry={onRetry}
                retrying={!!row.matches.retryRunId && retrying.has(row.matches.retryRunId)}
                field="match"
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
