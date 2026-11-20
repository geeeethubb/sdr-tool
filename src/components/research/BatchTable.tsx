"use client";
/**
 * The reference-company rows: Reference company | Company brief | East Bay matches.
 * A finished cell is an action link ("Open brief", "View 4 matches") with its provenance and the eligible vs
 * needs-review counts in words beneath it; an unfinished cell shows icon + short state (Queued, Setup needed …).
 * Failed runs offer Retry on that run only. Link names are the visible text plus the company (sr-only), so the
 * accessible name always contains what is on screen.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { Archive, ChevronRight, Info, LoaderCircle, RotateCcw } from "lucide-react";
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
}: {
  cell: CellState;
  /** Accessible context, e.g. "World Pantry company brief". */
  context: string;
  onRetry?: (runId: string) => void;
  retrying?: boolean;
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
        {retrying ? <LoaderCircle size={15} className="spin" aria-hidden /> : <RotateCcw size={15} aria-hidden />}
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
    // Finished result: the visible text is the action; provenance and counts follow as plain text.
    main = (
      <Link href={cell.href!} className={`${s.state} ${s.stateAction}`}>
        <StateIcon icon={cell.icon} tone={cell.tone} />
        <span className={s.stateLabel}>
          {action}
          <span className="sr-only"> — {context}</span>
        </span>
        <ChevronRight size={16} aria-hidden className={s.chev} />
      </Link>
    );
  } else if (cell.href) {
    main = (
      <Link href={cell.href} className={s.state}>
        <StateIcon icon={cell.icon} tone={cell.tone} />
        <span className={s.stateText}>
          <span className={s.stateLabel}>
            <span className="sr-only">{context}: </span>
            {cell.label}
          </span>
          {cell.detail ? <span className={s.stateDetail}>{cell.detail}</span> : null}
        </span>
        <ChevronRight size={16} aria-hidden className={s.chev} />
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

  return (
    <div className={s.cell}>
      {main}
      {action && (cell.counts || cell.detail) ? (
        <div className={s.cellMeta}>
          {cell.counts ? <span className={s.cellCounts}>{cell.counts}</span> : null}
          {cell.detail ? <span className={s.stateDetail}>{cell.detail}</span> : null}
        </div>
      ) : null}
      {!action && cell.counts ? <span className={s.cellCounts}>{cell.counts}</span> : null}
      {cell.reason ? (
        INLINE_REASON.has(cell.icon) ? (
          <p className={s.reason}>{cell.reason}</p>
        ) : (
          <details className={s.why}>
            <summary>
              <Info size={13} aria-hidden />
              Why
            </summary>
            <p className={s.reason}>{cell.reason}</p>
          </details>
        )
      ) : null}
      {!failed ? retryButton(true) : null}
      {cell.saved ? (
        <Link href={cell.saved.href} className={s.savedLink}>
          <Archive size={13} aria-hidden />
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
      <caption className="sr-only">Reference companies: company brief and East Bay matches</caption>
      <thead>
        <tr>
          <th scope="col">Reference company</th>
          <th scope="col">Company brief</th>
          <th scope="col">East Bay matches</th>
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
              <span className={s.cellLabel} aria-hidden>
                Company brief
              </span>
              <StateCell
                cell={row.brief}
                context={`${row.name} company brief`}
                onRetry={onRetry}
                retrying={!!row.brief.retryRunId && retrying.has(row.brief.retryRunId)}
              />
            </td>
            <td>
              <span className={s.cellLabel} aria-hidden>
                East Bay matches
              </span>
              <StateCell
                cell={row.matches}
                context={`${row.name} East Bay matches`}
                onRetry={onRetry}
                retrying={!!row.matches.retryRunId && retrying.has(row.matches.retryRunId)}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
