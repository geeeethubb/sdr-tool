"use client";
/**
 * Pilot metrics as plain counts with their denominators in words (no charts, no scores). Leads with completed
 * attempts, people reached and next steps opened; dials (opening the dialer or copying a number) are shown apart
 * because they are not attempts. A range with no completed attempts says when numbers appear and links to Calls;
 * the detailed tables sit underneath in a disclosure.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight, Phone } from "lucide-react";
import type { MetricsView } from "@/lib/api-types";
import { CALL_OUTCOMES } from "@/lib/types";
import { useApi } from "@/lib/client/api";
import { plural } from "@/lib/client/format";
import { ErrorNotice, Spinner } from "@/components/ui";
import { METRICS_RANGES, fmtMinutes, metricsPath, pct, ratioText, type MetricsRange } from "./metricsFormat";
import s from "./metrics.module.css";

export function PilotMetrics() {
  const [range, setRange] = useState<MetricsRange>("all");
  // Recompute "from" only when the range changes, so polling never shifts the window.
  const path = useMemo(() => metricsPath(range), [range]);
  const { data, error, loading, reload } = useApi<MetricsView>(path);

  return (
    <main className="app-main">
      <div className={s.head}>
        <h1>Pilot metrics</h1>
        <div className="chips" role="group" aria-label="Date range">
          {METRICS_RANGES.map((r) => (
            <button key={r.id} type="button" className="chip" aria-pressed={range === r.id} onClick={() => setRange(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {error ? <ErrorNotice error={error} onRetry={() => void reload()} /> : null}
      {loading && !data ? <Spinner label="Loading metrics" /> : null}

      {data ? <MetricsBody data={data} busy={loading} /> : null}
    </main>
  );
}

/** Lead figures, the dials line, an honest empty range, then the detailed tables (presentational; no fetching). */
export function MetricsBody({ data, busy }: { data: MetricsView; busy?: boolean }) {
  const none = data.completedAttempts === 0;
  return (
    <div className="stack-task" aria-busy={busy || undefined}>
      <section aria-labelledby="m-summary">
        <h2 id="m-summary" className="sr-only">
          Summary
        </h2>
        <dl className={s.figures}>
          <div className={s.figure} data-figure="attempts">
            <dt>Completed attempts</dt>
            <dd>
              <span className={s.figureNum}>{data.completedAttempts}</span>
              <span className={s.figureSub}>Calls with a saved outcome</span>
            </dd>
          </div>
          <div className={s.figure} data-figure="reached">
            <dt>Reached a person</dt>
            <dd>
              <span className={s.figureNum}>{data.reachedPerson.count}</span>
              <span className={s.figureSub}>{ratioText(data.reachedPerson)}</span>
            </dd>
          </div>
          <div className={s.figure} data-figure="next-step">
            <dt>Opened a next step</dt>
            <dd>
              <span className={s.figureNum}>{data.openedNextStep.count}</span>
              <span className={s.figureSub}>{ratioText(data.openedNextStep)}</span>
            </dd>
          </div>
        </dl>
        <p className={s.dials}>
          Dials opened: <span className="strong tnum">{data.dialsOpened}</span> — dialer or copy actions, not attempts. An attempt counts once its
          outcome is saved.
        </p>
      </section>

      {none ? (
        <div className={s.emptyRange}>
          <p>
            <span className="strong">No completed attempts in this range.</span> Numbers appear after you save an outcome in Calls.
          </p>
          <Link href="/calls" className="btn btn-primary">
            <Phone size={16} aria-hidden /> Open Calls
          </Link>
        </div>
      ) : null}

      <details className="disclosure" open={!none || undefined}>
        <summary>Detailed tables</summary>
        <div className={`disclosure-body ${s.layout}`}>
          <section aria-labelledby="m-calls">
            <h3 id="m-calls" className="section-title">
              Calls
            </h3>
            <table className={`table ${s.table}`}>
              <thead>
                <tr>
                  <th scope="col">Measure</th>
                  <th scope="col" className={s.num}>
                    Count
                  </th>
                  <th scope="col" className={s.num}>
                    Of
                  </th>
                  <th scope="col" className={s.num}>
                    Rate
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Completed attempts</th>
                  <td className={s.num}>{data.completedAttempts}</td>
                  <td className={s.num} />
                  <td className={s.num} />
                </tr>
                {(
                  [
                    ["Reached a person", data.reachedPerson],
                    ["Opened a next step", data.openedNextStep],
                    ["Named referrals", data.namedReferrals],
                    ["Agreed follow-ups", data.agreedFollowUps],
                    ["Meetings booked", data.meetingsBooked],
                  ] as const
                ).map(([label, r], _i, rows) => (
                  <tr key={label}>
                    <th scope="row">
                      {label}
                      {r.label && rows.some(([, o]) => o.label !== r.label) ? <span className={s.sub}>{r.label}</span> : null}
                    </th>
                    <td className={s.num}>{r.count}</td>
                    <td className={s.num}>{r.denominator}</td>
                    <td className={s.num}>{pct(r.count, r.denominator)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">
                    Dials opened
                    <span className={s.sub}>Dialer or copy; not attempts</span>
                  </th>
                  <td className={s.num}>{data.dialsOpened}</td>
                  <td className={s.num} />
                  <td className={s.num} />
                </tr>
                <tr>
                  <th scope="row">
                    Research to first dial
                    <span className={s.sub}>Median across {plural(data.researchToFirstDial.facilitiesMeasured, "facility", "facilities")}</span>
                  </th>
                  <td className={s.num}>{fmtMinutes(data.researchToFirstDial.medianMinutes)}</td>
                  <td className={s.num} />
                  <td className={s.num} />
                </tr>
              </tbody>
            </table>
            {data.researchToFirstDial.samples.length ? (
              <details className={s.samples}>
                <summary>
                  <ChevronRight size={14} aria-hidden className={s.chev} />
                  Samples <span className="tnum">({data.researchToFirstDial.samples.length})</span>
                </summary>
                <ul className={s.sampleList}>
                  {data.researchToFirstDial.samples.map((x) => (
                    <li key={x.facilityId}>
                      <Link href={`/facilities/${x.facilityId}`}>{x.facilityName}</Link>
                      <span className="tnum">{fmtMinutes(x.minutes)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>

          <section aria-labelledby="m-outcomes">
            <h3 id="m-outcomes" className="section-title">
              Outcomes
            </h3>
            <table className={`table ${s.table}`}>
              <thead>
                <tr>
                  <th scope="col">Outcome</th>
                  <th scope="col" className={s.num}>
                    Count
                  </th>
                  <th scope="col" className={s.num}>
                    Share
                  </th>
                </tr>
              </thead>
              <tbody>
                {CALL_OUTCOMES.map((o) => {
                  const n = data.byOutcome.find((b) => b.outcome === o.value)?.count ?? 0;
                  return (
                    <tr key={o.value}>
                      <th scope="row">{o.label}</th>
                      <td className={s.num}>{n}</td>
                      <td className={s.num}>{pct(n, data.completedAttempts)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
      </details>
    </div>
  );
}
