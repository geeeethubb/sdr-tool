"use client";
/**
 * Territory (GET/PUT /api/settings/territory). A summary of the configured zones comes first: name, ZIP codes,
 * neighborhoods and whether a polygon is set. Edits open on demand: "Edit territory details" for the name, state and
 * search places, an Edit button per zone, and the polygon coordinates under "Advanced: polygon coordinates" inside a
 * zone. Zones take ZIPs, cities and neighborhoods as comma-separated lists and an optional [lat, lng] polygon. A
 * failed save opens every section with an error and moves focus to the first invalid field. Saving re-checks every
 * facility and reports how many.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Plus, X } from "lucide-react";
import type { TerritorySettings } from "@/lib/api-types";
import { api, ApiClientError, useApi } from "@/lib/client/api";
import { fmtDateTime, plural } from "@/lib/client/format";
import { ErrorNotice, Spinner } from "@/components/ui";
import {
  blankZone,
  emptyErrors,
  fromForm,
  hasErrors,
  recheckedCount,
  serverIssuesToErrors,
  slugify,
  splitPlaces,
  toForm,
  zoneSummary,
  type TerritoryErrors,
  type TerritoryForm,
  type ZoneForm,
} from "./territoryForm";
import s from "./settings.module.css";
import { ICON } from "@/components/ui/icons";

export { listPreview, zoneSummary } from "./territoryForm";

function FieldError({ id, msg }: { id: string; msg?: string }) {
  if (!msg) return null;
  return (
    <span id={id} className="error-text">
      {msg}
    </span>
  );
}

/**
 * Compact summary of the territory: "{name}, {state}", the search places, then one row per zone with an Edit
 * button (aria-expanded) that opens that zone's editor below.
 */
export function TerritorySummary({
  form,
  openZones,
  onToggleZone,
  editorId,
}: {
  form: TerritoryForm;
  openZones?: ReadonlySet<string>;
  onToggleZone?: (key: string) => void;
  editorId?: (key: string) => string;
}) {
  const places = splitPlaces(form.searchPlaces);
  return (
    <div className={s.terrSummary}>
      <p className={s.terrLine}>
        <span className="strong">
          {form.name || "Unnamed territory"}
          {form.state ? `, ${form.state}` : ""}
        </span>
        <span className="muted">
          {" "}
          · {plural(form.zones.length, "zone")} · Search places: {places.length ? places.join("; ") : "none"}
        </span>
      </p>
      <div className="table-wrap">
        <table className={`table ${s.zoneTable}`}>
          <caption className="sr-only">Territory zones</caption>
          <thead>
            <tr>
              <th scope="col">Zone</th>
              <th scope="col">ZIP codes</th>
              <th scope="col">Neighborhoods</th>
              <th scope="col">Polygon</th>
              <th scope="col">
                <span className="sr-only">Edit</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {form.zones.map((z) => {
              const row = zoneSummary(z);
              const open = openZones?.has(z.key) ?? false;
              return (
                <tr key={z.key} data-zone={z.id || slugify(z.name)}>
                  <th scope="row">{row.name}</th>
                  <td data-label="ZIP codes" className="tnum">
                    {row.zips}
                  </td>
                  <td data-label="Neighborhoods">{row.neighborhoods}</td>
                  <td data-label="Polygon">{row.polygon}</td>
                  <td className={s.zoneEditCell}>
                    {onToggleZone ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-expanded={open}
                        aria-controls={editorId ? editorId(z.key) : undefined}
                        onClick={() => onToggleZone(z.key)}
                      >
                        {open ? "Close" : "Edit"}
                        <span className="sr-only"> {row.name}</span>
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ZoneEditor({
  zone,
  errors,
  onChange,
  onRemove,
  canRemove,
  isNew,
}: {
  zone: ZoneForm;
  errors: Partial<Record<keyof ZoneForm, string>>;
  onChange: (z: ZoneForm) => void;
  onRemove: () => void;
  canRemove: boolean;
  isNew: boolean;
}) {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof ZoneForm>(k: K, v: ZoneForm[K]) => onChange({ ...zone, [k]: v });
  const derivedId = zone.id || slugify(zone.name);
  const desc = (k: string, has?: string) => (has ? id(`${k}-err`) : undefined);
  const hasPolygon = !!zone.polygon.trim();
  return (
    <fieldset className={s.zone} style={{ minWidth: 0 }}>
      <legend className={s.zoneLegend}>{zone.name.trim() || "New zone"}</legend>
      <div className={s.zoneHead}>
        <div className="field">
          <label htmlFor={id("name")}>Zone name</label>
          <input
            id={id("name")}
            className="input"
            value={zone.name}
            onChange={(e) => set("name", e.target.value)}
            aria-invalid={!!errors.name || undefined}
            aria-describedby={desc("name", errors.name)}
            data-zone-name=""
          />
          <FieldError id={id("name-err")} msg={errors.name} />
        </div>
        {isNew ? (
          <div className="field" style={{ flex: "0 1 220px" }}>
            <label htmlFor={id("zid")}>Zone id</label>
            <input
              id={id("zid")}
              className="input mono"
              value={zone.id}
              placeholder={derivedId || "auto from name"}
              onChange={(e) => set("id", e.target.value)}
              aria-invalid={!!errors.id || undefined}
              aria-describedby={desc("zid", errors.id)}
            />
            <FieldError id={id("zid-err")} msg={errors.id} />
          </div>
        ) : (
          <span className={s.zoneId}>
            Zone id <span className="mono">{zone.id}</span>
            {errors.id ? <span className="error-text"> {errors.id}</span> : null}
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRemove} disabled={!canRemove} aria-label={`Remove zone ${zone.name || ""}`.trim()}>
          <X size={ICON} aria-hidden />
          Remove
        </button>
      </div>
      <div className={s.zoneGrid}>
        <div className="field">
          <label htmlFor={id("zips")}>ZIP codes</label>
          <input
            id={id("zips")}
            className="input tnum"
            value={zone.zips}
            onChange={(e) => set("zips", e.target.value)}
            placeholder="94607, 94501"
            aria-invalid={!!errors.zips || undefined}
            aria-describedby={desc("zips", errors.zips)}
          />
          <FieldError id={id("zips-err")} msg={errors.zips} />
        </div>
        <div className="field">
          <label htmlFor={id("cities")}>Cities</label>
          <input id={id("cities")} className="input" value={zone.cities} onChange={(e) => set("cities", e.target.value)} placeholder="Oakland, Alameda" />
          <FieldError id={id("cities-err")} msg={errors.cities} />
        </div>
        <div className="field">
          <label htmlFor={id("hoods")}>Neighborhoods</label>
          <input
            id={id("hoods")}
            className="input"
            value={zone.neighborhoods}
            onChange={(e) => set("neighborhoods", e.target.value)}
            placeholder="Jack London Square, Alameda Point"
          />
          <FieldError id={id("hoods-err")} msg={errors.neighborhoods} />
        </div>
      </div>
      <div className="field" style={{ marginTop: 10 }}>
        <label htmlFor={id("notes")}>Notes</label>
        <input id={id("notes")} className="input" value={zone.notes} onChange={(e) => set("notes", e.target.value)} />
        <FieldError id={id("notes-err")} msg={errors.notes} />
      </div>
      {/* Advanced settings: opened on demand, and automatically when the polygon has an error. */}
      <details className={`disclosure ${s.advanced}`} open={errors.polygon ? true : undefined} data-advanced="polygon">
        <summary>
          Advanced: polygon coordinates
          <span className="small muted">{hasPolygon ? "(set)" : "(none)"}</span>
        </summary>
        <div className="disclosure-body">
          <div className="field">
            <label htmlFor={id("poly")}>Polygon · [lat, lng] pairs (optional)</label>
            <textarea
              id={id("poly")}
              className={`textarea ${s.polygon}`}
              value={zone.polygon}
              onChange={(e) => set("polygon", e.target.value)}
              spellCheck={false}
              placeholder="[[37.80, -122.29], [37.78, -122.25], [37.76, -122.27]]"
              aria-invalid={!!errors.polygon || undefined}
              aria-describedby={desc("poly", errors.polygon)}
            />
            <FieldError id={id("poly-err")} msg={errors.polygon} />
          </div>
        </div>
      </details>
    </fieldset>
  );
}

/** Loads the saved territory, then renders the summary and the on-demand editor. */
export function TerritoryEditor() {
  const q = useApi<TerritorySettings>("/api/settings/territory");
  if (!q.data) return q.error ? <ErrorNotice error={q.error} onRetry={() => void q.reload()} /> : <Spinner />;
  return <TerritoryPanel settings={q.data} />;
}

/** Summary + editor for a loaded territory (presentational state only; saving PUTs /api/settings/territory). */
export function TerritoryPanel({ settings }: { settings: TerritorySettings }) {
  const uid = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<TerritoryForm>(() => toForm(settings.territory));
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(form.zones.map((z) => z.key)));
  const [errors, setErrors] = useState<TerritoryErrors>(emptyErrors());
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(settings.updatedAt ?? null);
  const [openZones, setOpenZones] = useState<Set<string>>(() => new Set());
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusFirstError, setFocusFirstError] = useState(0);
  const [focusZone, setFocusZone] = useState<string | null>(null);

  // After a failed save: the sections with errors are open; move focus to the first invalid field.
  useEffect(() => {
    if (!focusFirstError) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusFirstError]);
  // After Add zone: focus the new zone's name.
  useEffect(() => {
    if (!focusZone) return;
    document.getElementById(editorId(focusZone))?.querySelector<HTMLElement>("[data-zone-name]")?.focus();
    setFocusZone(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusZone]);

  const editorId = (key: string) => `${uid}-zone-${key}`;

  const update = (next: TerritoryForm) => {
    setForm(next);
    setDirty(true);
    setResult(null);
  };
  const setZone = (key: string, z: ZoneForm) => update({ ...form, zones: form.zones.map((x) => (x.key === key ? z : x)) });
  const toggleZone = (key: string) =>
    setOpenZones((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  /** Open every section holding an error, then focus the first invalid field. */
  const revealErrors = (errs: TerritoryErrors) => {
    const zoneKeys = Object.entries(errs.zone)
      .filter(([, z]) => Object.keys(z).length)
      .map(([k]) => k);
    if (zoneKeys.length) setOpenZones((prev) => new Set([...prev, ...zoneKeys]));
    if (errs.name || errs.state || errs.searchPlaces) setDetailsOpen(true);
    setFocusFirstError((n) => n + 1);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const { config, errors: errs } = fromForm(form);
    setErrors(errs);
    if (!config) {
      revealErrors(errs);
      return;
    }
    setSaving(true);
    setResult(null);
    try {
      const res = await api<TerritorySettings>("/api/settings/territory", { method: "PUT", json: { territory: config, updatedAt } });
      const next = toForm(res.territory ?? config);
      setForm(next);
      setSavedIds(new Set(next.zones.map((z) => z.key)));
      setOpenZones(new Set());
      setUpdatedAt(res.updatedAt ?? null);
      setDirty(false);
      const n = recheckedCount(res);
      setResult(n == null ? "Saved." : `Saved · ${plural(n, "facility", "facilities")} re-checked.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 400) {
        const mapped = serverIssuesToErrors(err.details, form, err.message);
        setErrors(mapped);
        revealErrors(mapped);
      } else {
        setErrors({ ...emptyErrors(), form: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setSaving(false);
    }
  };

  const addZone = () => {
    const z = blankZone();
    update({ ...form, zones: [...form.zones, z] });
    setOpenZones((prev) => new Set([...prev, z.key]));
    setFocusZone(z.key);
  };

  const invalid = hasErrors(errors);
  return (
    <form onSubmit={save} noValidate ref={formRef}>
      <TerritorySummary form={form} openZones={openZones} onToggleZone={toggleZone} editorId={editorId} />

      <details className="disclosure" open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)} data-territory-details="">
        <summary>Edit territory details</summary>
        <div className="disclosure-body">
          <div className={s.terrTop}>
            <div className="field">
              <label htmlFor={`${uid}-name`}>Name</label>
              <input
                id={`${uid}-name`}
                className="input"
                value={form.name}
                onChange={(e) => update({ ...form, name: e.target.value })}
                aria-invalid={!!errors.name || undefined}
                aria-describedby={errors.name ? `${uid}-name-err` : undefined}
              />
              <FieldError id={`${uid}-name-err`} msg={errors.name} />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-state`}>State</label>
              <input
                id={`${uid}-state`}
                className="input"
                value={form.state}
                maxLength={2}
                onChange={(e) => update({ ...form, state: e.target.value.toUpperCase() })}
                aria-invalid={!!errors.state || undefined}
                aria-describedby={errors.state ? `${uid}-state-err` : undefined}
              />
              <FieldError id={`${uid}-state-err`} msg={errors.state} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 10, maxWidth: 720 }}>
            <label htmlFor={`${uid}-places`}>Search places</label>
            <input
              id={`${uid}-places`}
              className="input"
              value={form.searchPlaces}
              onChange={(e) => update({ ...form, searchPlaces: e.target.value })}
              placeholder="Oakland, CA; Alameda, CA; Emeryville, CA; West Berkeley"
              aria-invalid={!!errors.searchPlaces || undefined}
              aria-describedby={errors.searchPlaces ? `${uid}-places-err` : `${uid}-places-hint`}
            />
            <span id={`${uid}-places-hint`} className="small muted">
              Separate places with semicolons.
            </span>
            <FieldError id={`${uid}-places-err`} msg={errors.searchPlaces} />
          </div>
        </div>
      </details>

      {form.zones.map((z) => (
        <div key={z.key} id={editorId(z.key)} hidden={!openZones.has(z.key)} data-zone-editor="">
          <ZoneEditor
            zone={z}
            errors={errors.zone[z.key] ?? {}}
            onChange={(nz) => setZone(z.key, nz)}
            onRemove={() => {
              update({ ...form, zones: form.zones.filter((x) => x.key !== z.key) });
              setOpenZones((prev) => {
                const next = new Set(prev);
                next.delete(z.key);
                return next;
              });
            }}
            canRemove={form.zones.length > 1}
            isNew={!savedIds.has(z.key)}
          />
        </div>
      ))}
      {errors.zones ? <p className="error-text" style={{ marginTop: 8 }}>{errors.zones}</p> : null}

      <div className={s.saveBar}>
        <button type="button" className="btn" onClick={addZone}>
          <Plus size={ICON} aria-hidden />
          Add zone
        </button>
        {/* Stays in place after saving (focus is not lost); disabled until something changes, with the reason beside it. */}
        <button type="submit" className="btn btn-primary" disabled={saving || !dirty}>
          {saving ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
          Save territory
        </button>
        {result ? (
          <span className="small strong" role="status">
            {result}
          </span>
        ) : null}
        {!result && !dirty ? <span className="small muted">No unsaved changes{updatedAt ? ` · last saved ${fmtDateTime(updatedAt)}` : ""}</span> : null}
        {dirty && !invalid ? <span className="small muted">Unsaved changes</span> : null}
      </div>
      {errors.form ? (
        <div style={{ marginTop: 10 }}>
          <ErrorNotice error={errors.form} />
        </div>
      ) : invalid ? (
        <p className="error-text" role="alert" style={{ marginTop: 8 }}>
          Fix the highlighted fields.
        </p>
      ) : null}
    </form>
  );
}
