"use client";
/**
 * Research tools under the reference companies: "Research a company" (name or domain -> brief or site picker; deep link
 * /research#research-company) and "Find similar plants" (plain-language request, optional reference brief -> saved
 * search; deep link /research#find-similar). Their submit buttons are secondary so the batch action stays the one
 * primary action.
 *
 * Find similar plants is also the "Edit this search" form (decision 8, B10): /research?edit=<searchId>#find-similar
 * reads the search's editDraft (GET only) and prefills the query, the reference brief and an editable name; the
 * territory is shown read-only, with a note when the active territory differs from the search's. Nothing is posted
 * before submit; submit starts a NEW run (POST /api/discover with editedFromSearchId) and opens the new search — the
 * original search, its results and its history stay. /research?reference=<briefId>#find-similar preselects a reference.
 * Both are followed on a full load and on a same-page soft navigation (the Research home row's "Edit this search"):
 * the form enters edit mode, prefills and takes focus either way. Every text field is held to its route's own limit
 * (SEARCH_NAME_MAX, DISCOVER_QUERY_MAX, COMPANY_QUERY_MAX, COMPANY_LOCATION_MAX), so nothing typed, pasted or
 * prefilled fails only on submit.
 *
 * Research a company has an optional second field, "Plant city or address": the plant the rep means ("Bartlett, IL",
 * "1350 Munger Rd, Bartlett, IL"), sent as POST /api/research `location` only when filled. /research?company=<name>
 * #research-company (the brief's "Not one of these?") prefills the name and lands on the location field. A location
 * the server's reader (parseLocation) cannot read is the location field's error — checked before sending and on the
 * route's 400 alike: that field gets aria-invalid, its description points at the message, and it takes focus.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { KeyRound, LoaderCircle, RotateCcw } from "lucide-react";
import type { BriefSummary, DiscoverRequest, EditSearchDraft, ResearchRequest, RunDetail, RunView, SavedSearchView, StartedRun, TerritorySettings } from "@/lib/api-types";
import {
  CANCEL_EDIT,
  EDIT_RUN_NOTE,
  EDIT_THIS_SEARCH,
  FIND_PLANTS,
  PLANT_LOCATION_LABEL,
  PLANT_LOCATION_PLACEHOLDER,
  RESEARCH_A_COMPANY,
  RUN_EDITED_SEARCH,
  SEARCH_NAME_LABEL,
  TERRITORY_FIELD_LABEL,
  territoryDiffersNote,
  territoryNameOr,
} from "@/lib/client/vocabulary";
import { api, ApiClientError } from "@/lib/client/api";
import { LOCATION_HELP, parseLocation } from "@/lib/research/queryLocation";
import { ErrorNotice, Spinner } from "@/components/ui";
import { focusFirstField } from "@/components/ui/hashTarget";
import { ICON } from "@/components/ui/icons";
import { briefHref, searchHref } from "./batchRows";
import { briefTitle, defaultReferenceQuery, displayQueryText } from "./labels";
import { useRunPoll } from "./useRunPoll";
import s from "./research.module.css";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface ActiveTerritory {
  id: string;
  name: string;
}

/** The active territory (GET /api/settings/territory), or null when it cannot be read. */
async function readActiveTerritory(): Promise<ActiveTerritory | null> {
  try {
    const t = await api<TerritorySettings>("/api/settings/territory");
    const name = t.territory?.name?.trim();
    return t.territory?.id && name ? { id: t.territory.id, name } : null;
  } catch {
    return null;
  }
}

/**
 * The Edit this search prefill for a saved search: the server's editDraft (null for a saved public-records list, which
 * has no run to revise), else the same fields derived from the search itself for an older payload.
 */
export function editDraftOf(view: SavedSearchView): EditSearchDraft | null {
  if (view.editDraft !== undefined) return view.editDraft;
  if (view.inputKind === "saved_records") return null;
  const input = view.run?.input as { query?: string; kind?: EditSearchDraft["kind"] } | undefined;
  const kind: EditSearchDraft["kind"] = input?.kind ?? (view.referenceBriefId ? "reference_brief" : "plain");
  return {
    query: input?.query?.trim() || displayQueryText(view.queryText, true),
    kind,
    referenceBriefId: view.referenceBriefId,
    referenceOrgName: view.referenceOrgName,
    name: view.name,
    territoryId: view.territory?.id ?? null,
    territoryName: view.territoryName ?? view.territory?.name ?? null,
  };
}

/** The territory note in edit mode: null when the search ran in the active territory (or either is unknown). */
export function editTerritoryNote(draft: Pick<EditSearchDraft, "territoryId" | "territoryName">, active: ActiveTerritory | null): string | null {
  if (!active) return null;
  const differs = draft.territoryId ? draft.territoryId !== active.id : !!draft.territoryName && draft.territoryName.trim() !== active.name.trim();
  return differs ? territoryDiffersNote(draft.territoryName, active.name) : null;
}

/*
 * The routes' own text limits, one per field (K26: one limit for client and server). Each route collapses whitespace
 * (squish) and then rejects anything longer with a bare 400 "Invalid request", so every field here carries its limit
 * as maxLength, and every value set or sent is clipped to it: a value can never fail only after submit.
 * tests/ui-research-edit-name-limit.test.ts and tests/ui-research-input-limits.test.ts check each against its route.
 */
/** The longest search name POST /api/discover accepts (`name`: squished, then at most 120). */
export const SEARCH_NAME_MAX = 120;
/** The longest "What to find" request POST /api/discover accepts (`query`: squished, then at most 400). */
export const DISCOVER_QUERY_MAX = 400;
/** The longest "Name or domain" POST /api/research accepts (`query`: squished, then at most 200). */
export const COMPANY_QUERY_MAX = 200;
/** The longest "Plant city or address" POST /api/research accepts (`location`: squished, then at most 200; LOCATION_MAX). */
export const COMPANY_LOCATION_MAX = 200;

/**
 * The plant location's error, checked before submit with the server's own reader (parseLocation, the rule POST
 * /api/research applies): LOCATION_HELP when a filled location cannot be read, else null (empty is fine: optional).
 */
export function locationProblem(location: string | null | undefined): string | null {
  const loc = clipText(location, COMPANY_LOCATION_MAX);
  return loc && !parseLocation(loc) ? LOCATION_HELP : null;
}

/** A 400 from POST /api/research about the plant location (its unreadable-location answer, or the field's own limit). */
export function isLocationRejection(e: unknown): boolean {
  if (!(e instanceof ApiClientError) || e.status !== 400) return false;
  if (e.message === LOCATION_HELP) return true;
  const details = e.details as { field?: unknown } | { path?: unknown[] }[] | null | undefined;
  if (Array.isArray(details)) return details.some((i) => Array.isArray(i?.path) && i.path[0] === "location");
  return details?.field === "location";
}

/**
 * The POST /api/research body: the name (clipped to COMPANY_QUERY_MAX) and, only when the rep filled it, the plant
 * location (clipped to COMPANY_LOCATION_MAX). An empty location sends exactly { query } — the single-field request.
 */
export function researchBody(query: string, location: string | null | undefined): ResearchRequest {
  const body: ResearchRequest = { query: clipText(query, COMPANY_QUERY_MAX) };
  const loc = clipText(location, COMPANY_LOCATION_MAX);
  if (loc) body.location = loc;
  return body;
}

/**
 * Text as the routes read it: whitespace collapsed and trimmed (their squish), cut to `max` UTF-16 units — the unit
 * of both maxLength and the routes' `.max()` — never splitting a surrogate pair. Empty when nothing is left.
 */
export function clipText(raw: string | null | undefined, max: number): string {
  let v = (raw ?? "").replace(/\s+/g, " ").trim();
  if (v.length > max) {
    v = v.slice(0, max);
    if (/[\uD800-\uDBFF]$/.test(v)) v = v.slice(0, -1);
    v = v.trim();
  }
  return v;
}

/** A search name as the server stores it: clipText to SEARCH_NAME_MAX. Empty when nothing is left. */
export function cleanSearchName(raw: string | null | undefined): string {
  return clipText(raw, SEARCH_NAME_MAX);
}

/**
 * The POST /api/discover body. A reference-only request (no text typed) is named after the active territory; an edit
 * carries editedFromSearchId and the (edited) name, so the server creates a new run and saved search.
 */
export function discoverBody(a: {
  query: string;
  referenceBriefId: string | null;
  referenceTitle: string | null;
  territoryName: string | null;
  name?: string | null;
  editedFromSearchId?: string | null;
}): DiscoverRequest {
  // Held to the route's limit, typed or generated (a long territory or reference name cannot push it over either).
  const q = clipText(a.query, DISCOVER_QUERY_MAX);
  const body: DiscoverRequest = a.referenceBriefId
    ? {
        query: q.length >= 2 ? q : clipText(defaultReferenceQuery(a.territoryName, a.referenceTitle), DISCOVER_QUERY_MAX),
        kind: "reference_brief",
        referenceBriefId: a.referenceBriefId,
      }
    : { query: q, kind: "plain" };
  const name = cleanSearchName(a.name);
  if (name) body.name = name;
  if (a.editedFromSearchId) body.editedFromSearchId = a.editedFromSearchId;
  return body;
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
        <KeyRound size={ICON} aria-hidden style={{ flex: "none", marginTop: 2 }} />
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
              {retrying ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <RotateCcw size={ICON} aria-hidden />}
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

/**
 * Reports the company a URL asks Research a company to prefill (`?company=<name>`, the brief's "Not one of these?"),
 * on load and after every later navigation. Renders nothing; in its own Suspense boundary like UrlIntent.
 */
function CompanyIntent({ onCompany }: { onCompany: (company: string | null) => void }) {
  const params = useSearchParams();
  const search = params ? params.toString() : null;
  useEffect(() => {
    onCompany(new URLSearchParams(search ?? window.location.search).get("company")?.trim() || null);
  }, [search, onCompany]);
  return null;
}

export function ResearchCompanyTool({ setupLine }: { setupLine: string | null }) {
  const router = useRouter();
  const inputId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("");
  /** The name came prefilled from the URL: the location field is where the rep types next (data-first-field). */
  const [landOnLocation, setLandOnLocation] = useState(false);
  const [focusAsk, setFocusAsk] = useState(0);
  const followedCompany = useRef<string | null>(null);
  const locationRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The plant location cannot be read (here, or by the server): marked on the location field, never on the name. */
  const [locationError, setLocationError] = useState<string | null>(null);
  const [focusLocation, setFocusLocation] = useState(0);
  const [runId, setRunId] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [settled, setSettled] = useState<RunDetail | null>(null);
  const [asked, setAsked] = useState("");

  // A rejected location takes focus once its error has rendered (aria-invalid and the description are set by then).
  useEffect(() => {
    if (focusLocation) locationRef.current?.focus();
  }, [focusLocation]);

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

  // ?company=<name> (the brief's "Not one of these?"): prefill the name once per company asked for, and land on the
  // plant location field — on a full load (ResearchHome's #research-company landing focuses the marked field too)
  // and on a same-page soft navigation (no hashchange fires, so the form takes focus itself).
  const onCompany = useCallback((company: string | null) => {
    if (!company || company === followedCompany.current) return;
    followedCompany.current = company;
    setQuery(clipText(company, COMPANY_QUERY_MAX));
    setLandOnLocation(true);
    setFocusAsk((n) => n + 1);
  }, []);
  useEffect(() => {
    if (focusAsk) focusFirstField(sectionRef.current);
  }, [focusAsk]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // The fields' maxLength stops typing and pasting at the route's limits; clip anyway so no value can reach them longer.
    const body = researchBody(query, location);
    const q = body.query;
    if (q.length < 2) {
      setError("Enter a company name or domain.");
      setLocationError(null);
      return;
    }
    // The server's own reader, before sending: an unreadable location is the location field's error.
    const problem = locationProblem(body.location);
    if (problem) {
      setError(null);
      setLocationError(problem);
      setFocusLocation((n) => n + 1);
      return;
    }
    setSubmitting(true);
    setError(null);
    setLocationError(null);
    setSettled(null);
    try {
      const started = await api<StartedRun>("/api/research", { method: "POST", json: body });
      setAsked(body.location ? `${q} — ${body.location}` : q);
      setLandOnLocation(false); // a later "Research a company" shortcut lands on the name again
      setRunId(started.runId);
      setRestartKey((k) => k + 1);
    } catch (err) {
      if (isLocationRejection(err)) {
        setLocationError(errMsg(err));
        setFocusLocation((n) => n + 1);
      } else {
        setError(errMsg(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const working = submitting || (!!runId && !settled && (!run || run.status === "queued" || run.status === "running"));

  return (
    <section ref={sectionRef} className={s.tool} id="research-company" aria-labelledby={`${inputId}-h`}>
      <Suspense fallback={null}>
        <CompanyIntent onCompany={onCompany} />
      </Suspense>
      <h2 id={`${inputId}-h`}>{RESEARCH_A_COMPANY}</h2>
      <form className={s.toolForm} onSubmit={submit} noValidate>
        {/* The name takes a whole row; the optional plant location shares the next one with the button. */}
        <div className={`field ${s.grow} ${s.fullRow}`}>
          <label htmlFor={inputId}>Name or domain</label>
          <input
            id={inputId}
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. a company name or its website"
            autoComplete="off"
            maxLength={COMPANY_QUERY_MAX}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? `${inputId}-err` : undefined}
          />
        </div>
        <div className={`field ${s.grow}`}>
          <label htmlFor={`${inputId}-loc`}>{PLANT_LOCATION_LABEL}</label>
          <input
            ref={locationRef}
            id={`${inputId}-loc`}
            className="input"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder={PLANT_LOCATION_PLACEHOLDER}
            autoComplete="off"
            maxLength={COMPANY_LOCATION_MAX}
            data-first-field={landOnLocation || undefined}
            aria-invalid={!!locationError || undefined}
            aria-describedby={locationError ? `${inputId}-loc-err` : undefined}
          />
        </div>
        <button type="submit" className="btn" disabled={working}>
          {working ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
          Research
        </button>
      </form>
      {error ? (
        <p className="error-text" id={`${inputId}-err`} style={{ marginTop: 6 }}>
          {error}
        </p>
      ) : null}
      {locationError ? (
        <p className="error-text" id={`${inputId}-loc-err`} style={{ marginTop: 6 }}>
          {locationError}
        </p>
      ) : null}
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

/** Edit mode of Find similar plants: the search being revised and what it was asked with. */
interface EditState {
  searchId: string;
  draft: EditSearchDraft | null;
  loading: boolean;
  error: string | null;
}

/** What the URL asks of Find similar plants (B10): `?edit=<searchId>` revises that search; `?reference=<briefId>` preselects a reference. */
export interface FindSimilarIntent {
  editId: string | null;
  referenceId: string | null;
}

/** The Find similar intent in a URL's search params (an edit wins over a reference). */
export function findSimilarIntent(params: { get(name: string): string | null } | null | undefined): FindSimilarIntent {
  const editId = params?.get("edit")?.trim() || null;
  const referenceId = editId ? null : params?.get("reference")?.trim() || null;
  return { editId, referenceId };
}

/**
 * Reports the URL's Find similar intent on load and after every later navigation, including a same-page soft
 * navigation (a Link or router.push to /research?edit=… while /research is open). That keeps the page mounted and
 * fires no hashchange, so only the router's search params see it. Renders nothing; it sits in its own Suspense
 * boundary (useSearchParams on a static page) so the form itself still renders on the server.
 */
function UrlIntent({ onIntent }: { onIntent: (intent: FindSimilarIntent) => void }) {
  const params = useSearchParams();
  const search = params ? params.toString() : null;
  useEffect(() => {
    onIntent(findSimilarIntent(new URLSearchParams(search ?? window.location.search)));
  }, [search, onIntent]);
  return null;
}

export function DiscoverTool({
  briefs,
  setupLine,
  activeTerritory = null,
}: {
  briefs: BriefSummary[];
  setupLine: string | null;
  /** The active territory (WorkspaceView.territory); read from Settings when absent. */
  activeTerritory?: ActiveTerritory | null;
}) {
  const router = useRouter();
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [refId, setRefId] = useState("");
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<EditState | null>(null);
  const [territory, setTerritory] = useState<ActiveTerritory | null>(activeTerritory);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [settled, setSettled] = useState<RunDetail | null>(null);

  useEffect(() => {
    if (activeTerritory) setTerritory(activeTerritory);
  }, [activeTerritory]);

  // ?edit=<searchId> prefills from that search (GET only); ?reference=<briefId> preselects a reference brief. Followed
  // on load AND on every later navigation (UrlIntent): "Edit this search" on a Research home row is a same-page soft
  // navigation, so this form is already mounted when the URL asks for an edit.
  const sectionRef = useRef<HTMLElement>(null);
  const [intent, setIntent] = useState<FindSimilarIntent | null>(null);
  const editId = intent?.editId ?? null;
  const referenceId = intent?.referenceId ?? null;
  /** The search this form is editing because the URL asked (null: a new search). */
  const followed = useRef<string | null>(null);
  /** Bumped when the form should take focus once the render that prompted it has committed. */
  const [focusAsk, setFocusAsk] = useState(0);

  useEffect(() => {
    if (!editId) {
      if (followed.current) {
        // The URL no longer asks for an edit (Back, the Research tab): the form is a new search again.
        followed.current = null;
        setEdit(null);
        setQuery("");
        setName("");
        setError(null);
        setRefId(referenceId ?? "");
      } else if (referenceId) {
        setRefId(referenceId);
      }
      if (referenceId) setFocusAsk((n) => n + 1);
      return;
    }
    followed.current = editId;
    let stopped = false;
    // Nothing from another search (or a half-typed new one) stays in the fields while this one loads.
    setEdit({ searchId: editId, draft: null, loading: true, error: null });
    setQuery("");
    setRefId("");
    setName("");
    setError(null);
    void (async () => {
      try {
        const view = await api<SavedSearchView>(`/api/searches/${encodeURIComponent(editId)}`);
        if (stopped) return;
        const draft = editDraftOf(view);
        setEdit({ searchId: editId, draft, loading: false, error: draft ? null : "This saved list has no search to edit. Start a new search below." });
        if (draft) {
          setQuery(clipText(draft.query, DISCOVER_QUERY_MAX));
          setRefId(draft.referenceBriefId ?? "");
          setName(cleanSearchName(draft.name));
        }
      } catch (e) {
        if (stopped) return;
        setEdit({ searchId: editId, draft: null, loading: false, error: errMsg(e) });
      }
      // Land on the form (edit mode, prefilled) with its first field focused, however the rep got here.
      setFocusAsk((n) => n + 1);
    })();
    return () => {
      stopped = true;
    };
  }, [editId, referenceId]);

  useEffect(() => {
    if (focusAsk) focusFirstField(sectionRef.current);
  }, [focusAsk]);

  // The read-only territory in edit mode needs the active one; read it from Settings when the page did not pass it.
  const editing = !!edit?.draft;
  useEffect(() => {
    if (!editing || territory) return;
    let stopped = false;
    void readActiveTerritory().then((t) => {
      if (!stopped && t) setTerritory(t);
    });
    return () => {
      stopped = true;
    };
  }, [editing, territory]);

  const references = briefs.filter((b) => b.status === "ready" || b.status === "saved_only");
  // A preselected or edited reference stays selectable even before (or without) its brief in the list.
  const missingRef = refId && !references.some((b) => b.id === refId) ? refId : null;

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

  const working = submitting || (!!runId && !settled && (!run || run.status === "queued" || run.status === "running"));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // While the search to edit is loading, a submit would start an unrelated new search.
    if (working || edit?.loading) return;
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
      const needsTerritory = !!refId && q.length < 2;
      const territoryName = needsTerritory ? (territory?.name ?? (await readActiveTerritory())?.name ?? null) : null;
      const body = discoverBody({
        query: q,
        referenceBriefId: refId || null,
        referenceTitle: ref ? briefTitle(ref) : (edit?.draft?.referenceOrgName ?? null),
        territoryName,
        name: editing ? name : null,
        editedFromSearchId: editing ? edit!.searchId : null,
      });
      const started = await api<StartedRun>("/api/discover", { method: "POST", json: body });
      setRunId(started.runId);
      setRestartKey((k) => k + 1);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSubmitting(false);
    }
  };

  const cancelEdit = () => {
    followed.current = null;
    setEdit(null);
    setQuery("");
    setRefId("");
    setName("");
    setError(null);
    // The Cancel button disappears with edit mode: keep the keyboard in the (now new-search) form.
    setFocusAsk((n) => n + 1);
    router.replace("/research#find-similar");
  };

  const draft = edit?.draft ?? null;
  const territoryNote = draft ? editTerritoryNote(draft, territory) : null;

  return (
    <section ref={sectionRef} className={s.tool} id="find-similar" aria-labelledby={`${baseId}-h`} data-mode={editing ? "edit" : undefined}>
      <Suspense fallback={null}>
        <UrlIntent onIntent={setIntent} />
      </Suspense>
      <h2 id={`${baseId}-h`}>{editing ? EDIT_THIS_SEARCH : "Find similar plants"}</h2>
      {edit?.loading ? <Spinner label="Loading the search" /> : null}
      {edit?.error ? <p className="small muted">{edit.error}</p> : null}
      {editing ? (
        <p className={s.editNote} data-field="edit-run-note">
          {EDIT_RUN_NOTE}
        </p>
      ) : null}
      <form className="stack-sm" onSubmit={submit} noValidate>
        {editing ? (
          <div className="field">
            <label htmlFor={`${baseId}-name`}>{SEARCH_NAME_LABEL}</label>
            <input id={`${baseId}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={SEARCH_NAME_MAX} />
          </div>
        ) : null}
        <div className="field">
          <label htmlFor={`${baseId}-q`}>What to find</label>
          <input
            id={`${baseId}-q`}
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. snack makers packing bags into cases"
            autoComplete="off"
            maxLength={DISCOVER_QUERY_MAX}
            aria-invalid={!!error || undefined}
          />
        </div>
        <div className={s.toolForm}>
          <div className={`field ${s.grow}`}>
            <label htmlFor={`${baseId}-ref`}>Reference brief</label>
            <select id={`${baseId}-ref`} className="select" value={refId} onChange={(e) => setRefId(e.target.value)}>
              <option value="">None</option>
              {missingRef ? <option value={missingRef}>{draft?.referenceOrgName ?? "Reference brief"}</option> : null}
              {references.map((b) => (
                <option key={b.id} value={b.id}>
                  {briefTitle(b)}
                  {b.facilityName ? ` — ${b.facilityName}` : ""}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn" disabled={working || !!edit?.loading}>
            {working ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
            {editing ? RUN_EDITED_SEARCH : FIND_PLANTS}
          </button>
        </div>
        {editing ? (
          <div className={s.readOnlyField} data-field="edit-territory">
            <span className={s.readOnlyLabel}>{TERRITORY_FIELD_LABEL}</span>
            {/* The search's own territory snapshot (B3 source table); the note says when a new run searches another. */}
            <span>{territoryNameOr(draft?.territoryName ?? territory?.name)}</span>
            {territoryNote ? <span className={s.territoryNote}>{territoryNote}</span> : null}
          </div>
        ) : null}
      </form>
      {editing ? (
        <p className={s.editCancel}>
          <button type="button" className="text-button" onClick={cancelEdit}>
            {CANCEL_EDIT}
          </button>
        </p>
      ) : null}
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
