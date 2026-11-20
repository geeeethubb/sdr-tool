"use client";
/**
 * Editable Salesforce-ready summary for a booked meeting. The territory rep reads the next commitment, contact,
 * meeting time and owner first (HandoffSummary), then the research still to verify; missing values say "Not
 * recorded" and a missing owner says "Unassigned" (with "add the territory rep" here). Every HandoffFields key is
 * editable below; unknown fields stay blank (never guessed). Copy and CSV always reflect saved values, so pending
 * edits are saved first.
 */
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { BadgeCheck, ChevronRight, Copy, Download, Loader2, Save } from "lucide-react";
import type { HandoffView, UpdateHandoffRequest } from "@/lib/api-types";
import type { HandoffFields } from "@/lib/types";
import { HANDOFF_FIELD_LABELS } from "@/lib/types";
import { api, useApi } from "@/lib/client/api";
import { fmtDateTime } from "@/lib/client/format";
import { EmptyState, ErrorNotice, Spinner, useToast } from "@/components/ui";
import { ICON, Icons } from "@/components/ui/icons";
import { ADD_TERRITORY_REP, ALL_HANDOFFS, HANDOFF_NOT_FOUND, UNASSIGNED } from "@/lib/client/vocabulary";
import { copyToClipboard } from "@/components/calls/browser";
import { zoneOptions } from "@/components/calls/outcome";
import { HANDOFF_GROUPS, MULTILINE_KEYS, NOT_RECORDED, SUMMARY_FIELD, changedFields, handoffSummary, inputTypeFor, type HandoffKey } from "./fields";
import { HandoffStatus } from "./HandoffStatus";
import s from "./handoff.module.css";

export function HandoffEditor({ handoffId }: { handoffId: string }) {
  const path = `/api/handoffs/${encodeURIComponent(handoffId)}`;
  const { data, error, loading, reload, mutate } = useApi<HandoffView>(path);
  const [edits, setEdits] = useState<Partial<HandoffFields>>({});
  const [busy, setBusy] = useState<null | "save" | "review" | "copy" | "csv">(null);
  const [actionError, setActionError] = useState<{ msg: string; retry: () => void } | null>(null);
  const [toast, notify] = useToast();

  const current: HandoffFields | null = useMemo(() => (data ? { ...data.fields, ...edits } : null), [data, edits]);
  const changes = useMemo(() => (data && current ? changedFields(data.fields, current) : {}), [data, current]);
  const dirty = Object.keys(changes).length > 0;

  // Unsaved edits survive an accidental tab close only with a prompt.
  useEffect(() => {
    if (!dirty) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [dirty]);

  if (error?.status === 404) {
    return (
      <main className="app-main">
        <h1>Handoff</h1>
        <HandoffNotFound />
      </main>
    );
  }

  const patch = async (body: UpdateHandoffRequest): Promise<HandoffView> => {
    const v = await api<HandoffView>(path, { method: "PATCH", json: body });
    mutate(v);
    setEdits({});
    return v;
  };

  /** Save pending edits (if any) and return the saved record. */
  const saved = async (): Promise<HandoffView | null> => {
    if (!data) return null;
    return dirty ? patch({ fields: changes }) : data;
  };

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError({ msg: e instanceof Error ? e.message : String(e), retry: () => void run(kind, fn) });
    } finally {
      setBusy(null);
    }
  };

  const onSave = () =>
    run("save", async () => {
      await patch({ fields: changes });
      notify("Saved");
    });

  const onReview = () =>
    run("review", async () => {
      await patch({ ...(dirty ? { fields: changes } : {}), status: "reviewed" });
      notify("Marked reviewed");
    });

  const onCopy = () =>
    run("copy", async () => {
      const v = await saved();
      if (!v) return;
      const ok = await copyToClipboard(v.copyText);
      notify(ok ? "Copied for Salesforce" : "Copy failed — use the preview below");
    });

  const onCsv = () =>
    run("csv", async () => {
      await saved();
      window.location.assign(`${path}/csv`);
    });

  const set = (k: HandoffKey, v: string) => setEdits((e) => ({ ...e, [k]: v }));

  return (
    <main className="app-main">
      <div className={s.head}>
        <Link href="/handoffs" className={s.back}>
          <Icons.back size={ICON} aria-hidden /> Handoffs
        </Link>
        <div className={s.titleRow}>
          <h1>{data?.facilityName ?? "Handoff"}</h1>
          {data ? <HandoffStatus status={data.status} /> : null}
          {dirty ? (
            <span className={s.dirty} role="status">
              Unsaved changes
            </span>
          ) : null}
        </div>
        {data ? (
          <div className="toolbar">
            <button type="button" className="btn btn-primary" onClick={() => void onSave()} disabled={!dirty || !!busy}>
              {busy === "save" ? <Loader2 size={ICON} className="spin" aria-hidden /> : <Save size={ICON} aria-hidden />}
              Save
            </button>
            <button type="button" className="btn" onClick={() => void onReview()} disabled={!!busy || (data.status !== "draft" && !dirty)}>
              {busy === "review" ? <Loader2 size={ICON} className="spin" aria-hidden /> : <BadgeCheck size={ICON} aria-hidden />}
              {data.status === "draft" || dirty ? "Mark reviewed" : "Reviewed"}
            </button>
            <button type="button" className="btn" onClick={() => void onCopy()} disabled={!!busy}>
              {busy === "copy" ? <Loader2 size={ICON} className="spin" aria-hidden /> : <Copy size={ICON} aria-hidden />}
              Copy
            </button>
            <button type="button" className="btn" onClick={() => void onCsv()} disabled={!!busy}>
              {busy === "csv" ? <Loader2 size={ICON} className="spin" aria-hidden /> : <Download size={ICON} aria-hidden />}
              Download CSV
            </button>
            <Link href={`/facilities/${data.facilityId}`} className="btn btn-ghost">
              <Icons.site size={ICON} aria-hidden /> Facility
            </Link>
          </div>
        ) : null}
        {actionError ? <ErrorNotice error={actionError.msg} onRetry={actionError.retry} /> : null}
      </div>

      {error && !data ? <ErrorNotice error={error} onRetry={() => void reload()} /> : null}
      {loading && !data ? <Spinner label="Loading handoff" /> : null}

      {data && current ? <HandoffSummary fields={current} ownerHint /> : null}

      {data && current ? (
        <form
          className={s.editor}
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty && !busy) void onSave();
          }}
        >
          {HANDOFF_GROUPS.map((g) => (
            <fieldset key={g.title} className={s.group}>
              <legend className="section-title">{g.title}</legend>
              <div className={s.grid}>
                {g.keys.map((k) => (
                  <FieldInput key={k} k={k} value={current[k] ?? ""} onChange={(v) => set(k, v)} />
                ))}
              </div>
            </fieldset>
          ))}
          <p className="small faint tnum">
            Created {fmtDateTime(data.createdAt)} · Updated {fmtDateTime(data.updatedAt)}
          </p>
          <details className={s.preview}>
            <summary>
              <ChevronRight size={ICON} aria-hidden className={s.chev} />
              Copy text{dirty ? " (saved version)" : ""}
            </summary>
            <pre className={s.copyPreview}>{data.copyText}</pre>
          </details>
        </form>
      ) : null}
      {toast}
    </main>
  );
}

/** Handoff not found: the page-level composition with the way back to Handoffs. */
export function HandoffNotFound() {
  return (
    <EmptyState
      title={HANDOFF_NOT_FOUND}
      state="not_found"
      action={
        <Link href="/handoffs" className="btn btn-primary">
          {ALL_HANDOFFS}
        </Link>
      }
    />
  );
}

/**
 * The lines a territory rep needs first, as a label / value list: next commitment, contact, meeting, owner, and the
 * research to verify when there is some. `ownerHint` (the detail page) adds "add the territory rep" beside Unassigned.
 */
export function HandoffSummary({ fields, ownerHint = false }: { fields: HandoffFields; ownerHint?: boolean }) {
  const unassigned = !fields.territoryRep?.trim();
  return (
    <section className={s.summary} aria-labelledby="handoff-summary-h">
      <h2 id="handoff-summary-h" className="sr-only">
        Summary
      </h2>
      <dl className="facts">
        {handoffSummary(fields).map((r) => (
          <Fragment key={r.key}>
            <dt data-summary={r.key}>{r.label}</dt>
            <dd data-field={SUMMARY_FIELD[r.key]} className={r.key === "research" ? s.research : undefined}>
              {r.key === "owner" && unassigned ? (
                <>
                  <span className="missing">{UNASSIGNED}</span>
                  {ownerHint ? <span className={s.hint}> · {ADD_TERRITORY_REP}</span> : null}
                </>
              ) : (
                (r.value ?? <span className="missing">{NOT_RECORDED}</span>)
              )}
            </dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}

function FieldInput({ k, value, onChange }: { k: HandoffKey; value: string; onChange: (v: string) => void }) {
  const id = `handoff-${k}`;
  const label = HANDOFF_FIELD_LABELS[k];
  if (MULTILINE_KEYS.has(k)) {
    return (
      <div className={`field ${s.wide}`}>
        <label htmlFor={id}>{label}</label>
        <textarea id={id} className="textarea" rows={2} value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    );
  }
  if (k === "meetingTimeZone") {
    const zones = zoneOptions(value || null);
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {zones.map((z) => (
            <option key={z.tz} value={z.tz}>
              {z.label}
            </option>
          ))}
          {value && !zones.some((z) => z.tz === value) ? <option value={value}>{value}</option> : null}
        </select>
      </div>
    );
  }
  const type = inputTypeFor(k, value);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`input ${type === "tel" || type === "datetime-local" ? "tnum" : ""}`}
        type={type}
        inputMode={type === "tel" ? "tel" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
      />
    </div>
  );
}
