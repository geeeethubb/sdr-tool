"use client";
/**
 * Booked meetings ready for the territory rep, with a CSV export of all handoffs. A handoff is drafted when a call
 * is saved with the outcome Meeting booked, so the empty state says so and links to Calls. Blank fields read
 * "Not recorded" (never guessed).
 */
import Link from "next/link";
import { Download, Phone } from "lucide-react";
import type { HandoffView } from "@/lib/api-types";
import { useApi } from "@/lib/client/api";
import { EmptyState, ErrorNotice, Spinner } from "@/components/ui";
import { NOT_RECORDED, accountSubline, contactSummary, meetingLabel, nextCommitment } from "./fields";
import { HandoffStatus } from "./HandoffStatus";
import s from "./handoff.module.css";

function Missing() {
  return <span className="missing">{NOT_RECORDED}</span>;
}

/** No handoffs yet: what creates the first one, and the route to it. */
export function HandoffsEmpty() {
  return (
    <EmptyState
      action={
        <Link href="/calls" className="btn btn-primary">
          <Phone size={16} aria-hidden /> Open Calls
        </Link>
      }
    >
      <span className="empty-title">No handoffs yet</span>
      <br />
      <span className="small">
        A handoff is drafted when you save a call with the outcome <strong>Meeting booked</strong>.
      </span>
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
          <th scope="col">Next commitment</th>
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
              <td data-label="Next commitment">{commitment || <Missing />}</td>
              <td data-label="Contact">{contact || <Missing />}</td>
              <td data-label="Meeting" className="tnum">
                {meeting || <Missing />}
              </td>
              <td data-label="Owner">{f.territoryRep || <Missing />}</td>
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
              <Download size={16} aria-hidden /> Export CSV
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
