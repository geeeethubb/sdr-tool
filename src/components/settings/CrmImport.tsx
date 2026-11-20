"use client";
/**
 * CRM import: .xlsx workbook or one CSV (with the tab it represents) -> preview -> resolve ambiguous / unmatched
 * rows -> commit. Locally, files are read by the local server into the local database; nothing leaves this computer.
 * On Vercel (`hosting` from GET /api/settings/providers) the server is the deployment, and a file over 4 MB is refused
 * before upload (Vercel rejects request bodies over 4.5 MB).
 */
import { useId, useMemo, useState, type FormEvent } from "react";
import { FileSpreadsheet, LoaderCircle, RotateCcw, Upload } from "lucide-react";
import type { ImportCommitResult, ImportPreview, ProviderStatus } from "@/lib/api-types";
import { api, useApi } from "@/lib/client/api";
import { hostingOf, importErrorText, importLeadText, importSizeError } from "@/lib/hosting";
import { plural } from "@/lib/client/format";
import { ErrorNotice, InlineDisclosure, Pill } from "@/components/ui";
import {
  CSV_TABS,
  buildResolutions,
  cellText,
  countByStatus,
  defaultChoices,
  isAcceptedImportFile,
  isCsvName,
  setAll,
  type Choices,
  type ImportMatch,
  type RowChoice,
} from "./importResolutions";
import s from "./settings.module.css";
import { ICON } from "@/components/ui/icons";

const SAMPLE_ROWS = 3;

function choiceValue(c: RowChoice | null): string {
  if (!c) return "";
  return c.action === "link" ? `link:${c.candidate}` : c.action;
}
function parseChoice(v: string): RowChoice | null {
  if (v === "new") return { action: "new" };
  if (v === "skip") return { action: "skip" };
  const m = v.match(/^link:(\d+)$/);
  return m ? { action: "link", candidate: Number(m[1]) } : null;
}

function MatchRow({ m, choice, onChoose }: { m: ImportMatch; choice: RowChoice | null; onChoose: (c: RowChoice | null) => void }) {
  const uid = useId();
  const current = choiceValue(choice);
  const opts: { value: string; label: string }[] = [
    ...m.candidates.map((c, i) => ({
      value: `link:${i}`,
      label: `Link to ${c.label}${c.score > 0 && c.score <= 1 ? ` · ${Math.round(c.score * 100)}% match` : ""}`,
    })),
    { value: "new", label: "Create new" },
    { value: "skip", label: "Skip" },
  ];
  return (
    <div className={s.matchRow}>
      <div style={{ minWidth: 0 }}>
        <div className="strong">{m.label || <span className="faint">Unlabeled row</span>}</div>
        <div className="xsmall faint tnum">
          {m.tab.replace(/_/g, " ")} · row {m.rowNumber}
        </div>
      </div>
      <fieldset className={s.choiceList}>
        <legend className="sr-only">Resolve {m.label || `row ${m.rowNumber}`}</legend>
        {opts.map((o) => (
          <label key={o.value} className={s.choice}>
            <input type="radio" name={`${uid}-choice`} value={o.value} checked={current === o.value} onChange={() => onChoose(parseChoice(o.value))} />
            <span>{o.label}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function PreviewTabs({ preview }: { preview: ImportPreview }) {
  return (
    <div className={s.tabs}>
      {preview.tabs.map((t) => {
        const mapped = Object.entries(t.mapping);
        const sampleCols = t.columns.slice(0, 8);
        return (
          <div key={t.tab} className={s.tabRow}>
            <div className={s.tabHead}>
              <span className={s.tabName}>{t.sheetName}</span>
              <span className="small tnum">{plural(t.rowCount, "row")}</span>
              <span className="small tnum muted">{t.newRows} new</span>
              <span className="xsmall faint">{t.tab.replace(/_/g, " ")}</span>
            </div>
            {mapped.length ? (
              <div className={s.mapping} role="group" aria-label="Column mapping">
                {mapped.map(([field, col]) => (
                  <span key={field} className={`${s.mapItem} ${col ? "" : s.mapItemMissing}`}>
                    {field.replace(/_/g, " ")} ← {col ?? "not found"}
                  </span>
                ))}
              </div>
            ) : null}
            {t.sample.length && sampleCols.length ? (
              <InlineDisclosure summary="Sample rows" style={{ marginTop: 6 }}>
                <div className={s.sampleWrap}>
                  <table className={s.sample}>
                    <thead>
                      <tr>
                        {sampleCols.map((c) => (
                          <th key={c} scope="col">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {t.sample.slice(0, SAMPLE_ROWS).map((row, i) => (
                        <tr key={i}>
                          {sampleCols.map((c) => (
                            <td key={c} title={cellText(row[c])}>
                              {cellText(row[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </InlineDisclosure>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

const RESULT_LABELS: [keyof ImportCommitResult, string][] = [
  ["rowsStored", "Rows stored"],
  ["rowsDuplicate", "Duplicates kept once"],
  ["orgsLinked", "Organizations linked"],
  ["facilitiesLinked", "Facilities linked"],
  ["customersMarked", "Customers marked"],
  ["contactsCreated", "Contacts created"],
  ["routesCreated", "Routes created"],
  ["callNotesImported", "Call notes imported"],
  ["unknownOwnership", "Ownership unknown"],
];

export function CrmImport() {
  const uid = useId();
  // Where the app runs (a name, never a value): the Vercel upload cap and the wording depend on it.
  const providers = useApi<ProviderStatus>("/api/settings/providers");
  const hosting = hostingOf(providers.data);
  const [file, setFile] = useState<File | null>(null);
  const [tab, setTab] = useState(CSV_TABS[0].value);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<ImportCommitResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const csv = !!file && isCsvName(file.name);
  const sizeError = file ? importSizeError(file.size, hosting) : null;
  const matches = preview?.matches ?? [];
  const counts = useMemo(() => countByStatus(matches), [matches]);
  const { resolutions, unresolved } = useMemo(() => buildResolutions(matches, choices), [matches, choices]);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setChoices({});
    setResult(null);
    setError(null);
    setInputKey((k) => k + 1);
  };

  const runPreview = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("Choose a .xlsx or .csv file.");
      return;
    }
    if (!isAcceptedImportFile(file.name)) {
      setError("Only .xlsx workbooks and .csv files can be imported.");
      return;
    }
    if (sizeError) {
      setError(sizeError);
      return;
    }
    setPreviewing(true);
    setError(null);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append("file", file, file.name);
      if (isCsvName(file.name)) fd.append("tab", tab);
      const p = await api<ImportPreview>("/api/import/preview", { method: "POST", body: fd });
      setPreview(p);
      setChoices(defaultChoices(p.matches));
    } catch (err) {
      setError(importErrorText(err));
    } finally {
      setPreviewing(false);
    }
  };

  const commit = async () => {
    if (!preview || unresolved.length) return;
    setCommitting(true);
    setError(null);
    try {
      const r = await api<ImportCommitResult>(`/api/import/${encodeURIComponent(preview.importId)}/commit`, { method: "POST", json: { resolutions } });
      setResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  const groups: { status: ImportMatch["status"]; title: string; bulk?: { label: string; choice: RowChoice }[] }[] = [
    { status: "ambiguous", title: "Choose a match" },
    {
      status: "unmatched",
      title: "No match",
      bulk: [
        { label: "Create all", choice: { action: "new" } },
        { label: "Skip all", choice: { action: "skip" } },
      ],
    },
  ];

  return (
    <div>
      <p className="small muted" style={{ marginBottom: 10 }} id={hosting === "vercel" ? `${uid}-limit` : undefined}>
        {importLeadText(hosting)}
      </p>
      <form className={s.importForm} onSubmit={runPreview} noValidate>
        <div className="field">
          <label htmlFor={`${uid}-file`}>Workbook or CSV</label>
          <input
            key={inputKey}
            id={`${uid}-file`}
            className={s.fileInput}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            aria-describedby={hosting === "vercel" ? `${uid}-limit` : undefined}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              setPreview(null);
              setResult(null);
              // On Vercel a file over 4 MB is refused here, before anything is uploaded (null locally).
              setError(f ? importSizeError(f.size, hosting) : null);
            }}
          />
        </div>
        {csv ? (
          <div className="field">
            <label htmlFor={`${uid}-tab`}>This CSV is</label>
            <select id={`${uid}-tab`} className="select" value={tab} onChange={(e) => setTab(e.target.value)}>
              {CSV_TABS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <button type="submit" className="btn" disabled={!file || previewing || !!sizeError}>
          {previewing ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <Upload size={ICON} aria-hidden />}
          Preview
        </button>
      </form>

      {/* sizeError also covers a file chosen before the hosting was known (always null locally). */}
      {error || sizeError ? (
        <div style={{ marginTop: 10 }}>
          <ErrorNotice error={(error ?? sizeError) as string} />
        </div>
      ) : null}

      {preview && !result ? (
        <div style={{ marginTop: 16 }}>
          <div className="inline">
            <FileSpreadsheet size={16} aria-hidden />
            <span className="strong">{preview.fileName}</span>
            {preview.alreadyImported ? <Pill tone="info">Imported before · duplicates are kept once</Pill> : null}
          </div>
          <PreviewTabs preview={preview} />

          {matches.length ? (
            <p className="small" style={{ marginTop: 14 }}>
              <span className="strong tnum">{counts.matched}</span> matched · <span className="strong tnum">{counts.ambiguous}</span> to choose ·{" "}
              <span className="strong tnum">{counts.unmatched}</span> without a match
            </p>
          ) : null}

          {groups.map((g) => {
            const rows = matches.filter((m) => m.status === g.status);
            if (!rows.length) return null;
            return (
              <div key={g.status} className={s.matchGroup}>
                <div className={s.matchGroupHead}>
                  <h3>
                    {g.title} <span className="faint tnum">({rows.length})</span>
                  </h3>
                  {g.bulk?.map((b) => (
                    <button key={b.label} type="button" className="btn btn-sm" onClick={() => setChoices((c) => setAll(matches, c, g.status, b.choice))}>
                      {b.label}
                    </button>
                  ))}
                </div>
                {rows.map((m) => (
                  <MatchRow key={m.importRowId} m={m} choice={choices[m.importRowId] ?? null} onChoose={(c) => setChoices((p) => ({ ...p, [m.importRowId]: c }))} />
                ))}
              </div>
            );
          })}

          {counts.matched ? (
            <InlineDisclosure
              className={s.matchGroup}
              summary={
                <>
                  Matched rows <span className="tnum">({counts.matched})</span>
                </>
              }
            >
              {matches
                .filter((m) => m.status === "matched")
                .map((m) => (
                  <MatchRow key={m.importRowId} m={m} choice={choices[m.importRowId] ?? null} onChoose={(c) => setChoices((p) => ({ ...p, [m.importRowId]: c }))} />
                ))}
            </InlineDisclosure>
          ) : null}

          <div className="inline" style={{ marginTop: 16 }}>
            <button type="button" className="btn btn-primary" onClick={() => void commit()} disabled={committing || unresolved.length > 0}>
              {committing ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
              Import
            </button>
            <button type="button" className="btn btn-ghost" onClick={reset} disabled={committing}>
              Cancel
            </button>
            {unresolved.length ? (
              <span className="small" role="status">
                Choose for {plural(unresolved.length, "row")} first.
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {result ? (
        <div style={{ marginTop: 16 }} role="status">
          <p className="strong">Imported {preview?.fileName}</p>
          <div className={s.results}>
            {RESULT_LABELS.map(([k, label]) => (
              <div key={k} className={s.stat}>
                <span className={s.statNum}>{String(result[k] ?? 0)}</span>
                <span className={s.statLabel}>{label}</span>
              </div>
            ))}
          </div>
          <button type="button" className="btn btn-sm" style={{ marginTop: 12 }} onClick={reset}>
            <RotateCcw size={ICON} aria-hidden />
            Import another file
          </button>
        </div>
      ) : null}
    </div>
  );
}
