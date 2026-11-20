"use client";
/**
 * Booked meetings ready for the territory rep, with a CSV export of all handoffs. A handoff is drafted when a call
 * is saved with the outcome Meeting booked, so the empty state says so and links to Calls. Blank fields read
 * "Not recorded" (never guessed); a handoff with no territory rep reads "Unassigned".
 */
import Link from "next/link";
import { Download, Phone } from "lucide-react";
import type { HandoffView } from "@/lib/api-types";
import { useApi } from "@/lib/client/api";
import { EmptyState, ErrorNotice, Spinner } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { HANDOFFS_EMPTY_SENTENCE, NEXT_COMMITMENT, NO_HANDOFFS_YET, OPEN_CALLS, UNASSIGNED, ownerText } from "@/lib/client/vocabulary";
import { NOT_RECORDED, accountSubline, contactSummary, meetingLabel, nextCommitment } from "./fields";
import { HandoffStatus } from "./HandoffStatus";
import s from "./handoff.module.css";

function Missing() {
  return <span className="missing">{NOT_RECORDED}</span>;
}

/** No handoffs yet: what creates the first one, and the route to it (the page-level composition, K14). */
export function HandoffsEmpty() {
  return (
    <EmptyState
      title={NO_HANDOFFS_YET}
      state="no_handoffs"
      action={
        <Link href="/calls" className="btn btn-primary">
          <Phone size={ICON} aria-hidden /> {OPEN_CALLS}
        </Link>
      }
    >
      {HANDOFFS_EMPTY_SENTENCE}
    </EmptyState>
  );
}

/** Presentational table (no fetching). The facility stays the first column. */
export function HandoffTable({ list }: { list: HandoffView[] }) {
  return (
    <table className={`table ${s.htable}`}>
      <thead>
        <tr>
          <th scope="col">Facility</th>
          <th scope="col">{NEXT_COMMITMENT}</th>
          <th scope="col">Contact</th>
          <th scope="col">Meeting</th>
          <th scope="col">Owner</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {list.map((h) => {
          const f = h.fields;
          const meeting = meetingLabel(f);
          const account = accountSubline(h);
          const commitment = nextCommitment(f);
          const contact = contactSummary({ ...f, contactPhone: "", contactEmail: "" });
          return (
            <tr key={h.id}>
              <td>
                <Link href={`/handoffs/${h.id}`} className={s.hname}>
                  {h.facilityName}
                </Link>
                {account ? <span className={s.sub}>{account}</span> : null}
              </td>
              <td data-label={NEXT_COMMITMENT} data-field="next-step">
                {commitment || <Missing />}
              </td>
              <td data-label="Contact">{contact || <Missing />}</td>
              <td data-label="Meeting" className="tnum">
                {meeting || <Missing />}
              </td>
              <td data-label="Owner" data-field="owner">
                {f.territoryRep?.trim() ? ownerText(f.territoryRep) : <span className="missing">{UNASSIGNED}</span>}
              </td>
              <td data-label="Status">
                <HandoffStatus status={h.status} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function HandoffList() {
  const { data, error, loading, reload } = useApi<HandoffView[]>("/api/handoffs");
  const list = data ?? [];
  return (
    <main className="app-main">
      <div className={s.head}>
        <h1>Handoffs</h1>
        {/* CSV export of every handoff; shown once there is something to export. */}
        {list.length ? (
          <div className="toolbar">
            <a href="/api/handoffs/csv" className="btn" download>
              <Download size={ICON} aria-hidden /> Export CSV
            </a>
          </div>
        ) : null}
      </div>
      {error && !data ? <ErrorNotice error={error} onRetry={() => void reload()} /> : null}
      {loading && !data ? <Spinner label="Loading handoffs" /> : null}
      {data && !list.length ? <HandoffsEmpty /> : null}
      {list.length ? <HandoffTable list={list} /> : null}
    </main>
  );
}
