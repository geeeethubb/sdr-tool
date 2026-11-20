"use client";
/**
 * Research tools under the reference companies: "Research a company" (name or domain -> brief or site picker) and
 * "Find similar plants" (plain-language request, optional reference brief -> saved search; deep link
 * /research#find-similar). Their submit buttons are secondary so the batch action stays the one primary action.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { KeyRound, LoaderCircle, RotateCcw } from "lucide-react";
import type { BriefSummary, DiscoverRequest, RunDetail, RunView, StartedRun, TerritorySettings } from "@/lib/api-types";
import { api } from "@/lib/client/api";
import { ErrorNotice, Spinner } from "@/components/ui";
import { briefHref, searchHref } from "./batchRows";
import { briefTitle, defaultReferenceQuery } from "./labels";
import { useRunPoll } from "./useRunPoll";
import s from "./research.module.css";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The active territory's name (GET /api/settings/territory), or null when it cannot be read. */
async function activeTerritoryName(): Promise<string | null> {
  try {
    const t = await api<TerritorySettings>("/api/settings/territory");
    return t.territory?.name?.trim() || null;
  } catch {
    return null;
  }
}

/** What to show when a run settles without something to open. */
function RunOutcome({
  run,
  setupLine,
  onRetry,
  retrying,
  savedHref,
}: {
  run: RunDetail;
  /** "Live research: Setup needed — …" when live research can't run (links to Settings). */
  setupLine: string | null;
  onRetry: () => void;
  retrying: boolean;
  savedHref?: string | null;
}) {
  const reason = run.statusReason ?? run.lastError ?? null;
  if (run.status === "pending") {
    return (
      <div className={`notice notice-warn ${s.toolStatus}`} role="status">
        <KeyRound size={16} aria-hidden style={{ flex: "none", marginTop: 2 }} />
        {setupLine ? <Link href="/settings">{setupLine}</Link> : <span>{reason ?? "Waiting on live research."}</span>}
      </div>
    );
  }
  if (run.status === "failed") {
    return (
      <div className={s.toolStatus}>
        <div className="notice notice-bad" role="alert">
          <span style={{ flex: 1 }}>{reason ?? "Research failed."}</span>
          {run.canRetry ? (
            <button type="button" className="btn btn-sm" onClick={onRetry} disabled={retrying}>
              {retrying ? <LoaderCircle size={14} className="spin" aria-hidden /> : <RotateCcw size={14} aria-hidden />}
              Retry
            </button>
          ) : null}
        </div>
        {savedHref ? (
          <p className="small" style={{ marginTop: 6 }}>
            <Link href={savedHref}>Open saved result</Link>
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <p className={`${s.toolStatus} muted`} role="status">
      {reason ?? "Nothing to open."}
    </p>
  );
}

function useRetry(runId: string | null, restart: () => void) {
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retry = async () => {
    if (!runId) return;
    setRetrying(true);
    setError(null);
    try {
      await api<RunView>(`/api/runs/${encodeURIComponent(runId)}/retry`, { method: "POST" });
      restart();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setRetrying(false);
    }
  };
  return { retry, retrying, error };
}

export function ResearchCompanyTool({ setupLine }: { setupLine: string | null }) {
  const router = useRouter();
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [settled, setSettled] = useState<RunDetail | null>(null);
  const [asked, setAsked] = useState("");

  const { run, error: pollError } = useRunPoll(
    runId,
    (r) => {
      if (r.outputBriefId && r.status !== "failed") {
        router.push(briefHref(r.outputBriefId));
      } else {
        setSettled(r);
      }
    },
    { restartKey },
  );
  const { retry, retrying, error: retryError } = useRetry(runId, () => {
    setSettled(null);
    setRestartKey((k) => k + 1);
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      setError("Enter a company name or domain.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSettled(null);
    try {
      const started = await api<StartedRun>("/api/research", { method: "POST", json: { query: q } });
      setAsked(q);
      setRunId(started.runId);
      setRestartKey((k) => k + 1);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSubmitting(false);
    }
  };

  const working = submitting || (!!runId && !settled && (!run || run.status === "queued" || run.status === "running"));

  return (
    <section className={s.tool} aria-labelledby={`${inputId}-h`}>
      <h2 id={`${inputId}-h`}>Research a company</h2>
      <form className={s.toolForm} onSubmit={submit} noValidate>
        <div className={`field ${s.grow}`}>
          <label htmlFor={inputId}>Name or domain</label>
          <input
            id={inputId}
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Peerless Coffee or peerlesscoffee.com"
            autoComplete="off"
            aria-invalid={!!error || undefined}
          />
        </div>
        <button type="submit" className="btn" disabled={working}>
          {working ? <LoaderCircle size={15} className="spin" aria-hidden /> : null}
          Research
        </button>
      </form>
      {error ? <p className="error-text" style={{ marginTop: 6 }}>{error}</p> : null}
      {working && runId ? (
        <div className={s.toolStatus}>
          <Spinner label={`Researching “${asked}”${run?.status === "queued" ? " · queued" : ""}`} />
        </div>
      ) : null}
      {pollError && !settled ? <p className="small faint">Reconnecting… ({pollError})</p> : null}
      {settled ? (
        <RunOutcome
          run={settled}
          setupLine={setupLine}
          onRetry={retry}
          retrying={retrying}
          savedHref={settled.outputBriefId ? briefHref(settled.outputBriefId) : null}
        />
      ) : null}
      {retryError ? <ErrorNotice error={retryError} /> : null}
    </section>
  );
}

export function DiscoverTool({ briefs, setupLine }: { briefs: BriefSummary[]; setupLine: string | null }) {
  const router = useRouter();
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [refId, setRefId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [settled, setSettled] = useState<RunDetail | null>(null);

  const references = briefs.filter((b) => b.status === "ready" || b.status === "saved_only");

  const { run, error: pollError } = useRunPoll(
    runId,
    (r) => {
      if (r.savedSearchId && r.status !== "failed" && r.status !== "blocked") {
        router.push(searchHref(r.savedSearchId));
      } else {
        setSettled(r);
      }
    },
    { restartKey },
  );
  const { retry, retrying, error: retryError } = useRetry(runId, () => {
    setSettled(null);
    setRestartKey((k) => k + 1);
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2 && !refId) {
      setError("Describe the plants to find, or pick a reference brief.");
      return;
    }
    const ref = references.find((b) => b.id === refId);
    setSubmitting(true);
    setError(null);
    setSettled(null);
    try {
      const body: DiscoverRequest = refId
        ? {
            query: q.length >= 2 ? q : defaultReferenceQuery(await activeTerritoryName(), ref ? briefTitle(ref) : null),
            kind: "reference_brief",
            referenceBriefId: refId,
          }
        : { query: q, kind: "plain" };
      const started = await api<StartedRun>("/api/discover", { method: "POST", json: body });
      setRunId(started.runId);
      setRestartKey((k) => k + 1);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSubmitting(false);
    }
  };

  const working = submitting || (!!runId && !settled && (!run || run.status === "queued" || run.status === "running"));

  return (
    <section className={s.tool} id="find-similar" aria-labelledby={`${baseId}-h`}>
      <h2 id={`${baseId}-h`}>Find similar plants</h2>
      <form className="stack-sm" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor={`${baseId}-q`}>What to find</label>
          <input
            id={`${baseId}-q`}
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. East Bay snack makers packing bags into cases"
            autoComplete="off"
            aria-invalid={!!error || undefined}
          />
        </div>
        <div className={s.toolForm}>
          <div className={`field ${s.grow}`}>
            <label htmlFor={`${baseId}-ref`}>Reference brief</label>
            <select id={`${baseId}-ref`} className="select" value={refId} onChange={(e) => setRefId(e.target.value)}>
              <option value="">None</option>
              {references.map((b) => (
                <option key={b.id} value={b.id}>
                  {briefTitle(b)}
                  {b.facilityName ? ` — ${b.facilityName}` : ""}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn" disabled={working}>
            {working ? <LoaderCircle size={15} className="spin" aria-hidden /> : null}
            Find plants
          </button>
        </div>
      </form>
      {error ? <p className="error-text" style={{ marginTop: 6 }}>{error}</p> : null}
      {working && runId ? (
        <div className={s.toolStatus}>
          <Spinner label={`Searching${run?.status === "queued" ? " · queued" : ""}`} />
        </div>
      ) : null}
      {pollError && !settled ? <p className="small faint">Reconnecting… ({pollError})</p> : null}
      {settled ? (
        <RunOutcome
          run={settled}
          setupLine={setupLine}
          onRetry={retry}
          retrying={retrying}
          savedHref={settled.savedSearchId ? searchHref(settled.savedSearchId) : null}
        />
      ) : null}
      {retryError ? <ErrorNotice error={retryError} /> : null}
    </section>
  );
}
