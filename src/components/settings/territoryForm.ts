/**
 * Pure territory editor model (no React, unit-tested): TerritoryConfig <-> form strings, inline validation,
 * and mapping server-side validation issues back onto fields.
 */
import type { TerritoryConfig, TerritoryZone } from "@/lib/types";

export interface ZoneForm {
  /** Stable React key for the editor row (never sent to the server). */
  key: string;
  id: string;
  name: string;
  zips: string;
  cities: string;
  neighborhoods: string;
  notes: string;
  /** JSON array of [lat, lng] pairs, or blank. */
  polygon: string;
}

export interface TerritoryForm {
  id: string;
  name: string;
  state: string;
  searchPlaces: string;
  zones: ZoneForm[];
}

export type ZoneField = "id" | "name" | "zips" | "cities" | "neighborhoods" | "polygon" | "notes";

export interface TerritoryErrors {
  form?: string;
  name?: string;
  state?: string;
  searchPlaces?: string;
  zones?: string;
  zone: Record<string, Partial<Record<ZoneField, string>>>;
}

export function emptyErrors(): TerritoryErrors {
  return { zone: {} };
}

export function hasErrors(e: TerritoryErrors): boolean {
  return !!(e.form || e.name || e.state || e.searchPlaces || e.zones) || Object.values(e.zone).some((z) => Object.keys(z).length > 0);
}

let keySeq = 0;
export function newZoneKey(): string {
  keySeq += 1;
  return `z${Date.now().toString(36)}${keySeq}`;
}

function uniqueParts(parts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const v = part.trim().replace(/\s+/g, " ");
    if (!v) continue;
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

/** Split a comma-, semicolon- or newline-separated list: trimmed, blanks dropped, case-insensitive duplicates removed. */
export function splitList(s: string): string[] {
  return uniqueParts(s.split(/[,\n;]/));
}

export function joinList(values: string[] | undefined | null): string {
  return (values ?? []).join(", ");
}

/** Search places keep their commas ("Oakland, CA"), so they are separated by semicolons or new lines. */
export function splitPlaces(s: string): string[] {
  return uniqueParts(s.split(/[;\n]/));
}

export function joinPlaces(values: string[] | undefined | null): string {
  return (values ?? []).join("; ");
}

/** "Oakland–Alameda estuary" -> "oakland-alameda-estuary". */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function polygonToText(polygon: [number, number][] | undefined): string {
  if (!polygon || polygon.length === 0) return "";
  return "[\n" + polygon.map(([lat, lng]) => `  [${lat}, ${lng}]`).join(",\n") + "\n]";
}

/** Parse the polygon textarea: blank = no polygon; otherwise a JSON array of ≥ 3 [lat, lng] pairs. */
export function parsePolygon(text: string): { polygon?: [number, number][]; error?: string } {
  const t = text.trim();
  if (!t) return {};
  let data: unknown;
  try {
    data = JSON.parse(t);
  } catch {
    return { error: "Polygon must be JSON, e.g. [[37.80, -122.29], [37.78, -122.25], [37.76, -122.27]]." };
  }
  if (!Array.isArray(data)) return { error: "Polygon must be a JSON array of [lat, lng] pairs." };
  const pts: [number, number][] = [];
  for (let i = 0; i < data.length; i++) {
    const p = data[i];
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "number" || typeof p[1] !== "number" || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      return { error: `Point ${i + 1} must be a [lat, lng] pair of numbers.` };
    }
    const [lat, lng] = p as [number, number];
    if (Math.abs(lat) > 90) {
      return {
        error:
          Math.abs(lng) <= 90
            ? `Point ${i + 1}: the first number looks like a longitude. Use [lat, lng] order.`
            : `Point ${i + 1}: latitude must be between -90 and 90.`,
      };
    }
    if (Math.abs(lng) > 180) return { error: `Point ${i + 1}: longitude must be between -180 and 180.` };
    pts.push([lat, lng]);
  }
  // A closing point equal to the first is allowed; it does not count toward the minimum.
  const distinct = pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? pts.length - 1 : pts.length;
  if (distinct < 3) return { error: "Polygon needs at least 3 points." };
  return { polygon: pts };
}

export function zoneToForm(z: TerritoryZone): ZoneForm {
  return {
    key: newZoneKey(),
    id: z.id,
    name: z.name,
    zips: joinList(z.zips),
    cities: joinList(z.cities),
    neighborhoods: joinList(z.neighborhoods),
    notes: z.notes ?? "",
    polygon: polygonToText(z.polygon),
  };
}

export function toForm(t: TerritoryConfig): TerritoryForm {
  return {
    id: t.id,
    name: t.name,
    state: t.state,
    searchPlaces: joinPlaces(t.searchPlaces),
    zones: t.zones.map(zoneToForm),
  };
}

export function blankZone(): ZoneForm {
  return { key: newZoneKey(), id: "", name: "", zips: "", cities: "", neighborhoods: "", notes: "", polygon: "" };
}

const ZIP_RE = /^\d{5}$/;
/** Server limits (src/app/api/settings/territory): inline validation stays in step so saves do not bounce. */
const MAX_NAME = 80;
const MAX_NOTES = 1000;
const MAX_POLYGON_POINTS = 1000;

function tooLong(values: string[], max = MAX_NAME): string | undefined {
  return values.find((v) => v.length > max);
}

/** Validate and convert the form. Returns the config only when there are no errors. */
export function fromForm(f: TerritoryForm): { config: TerritoryConfig | null; errors: TerritoryErrors } {
  const errors = emptyErrors();
  const name = f.name.trim();
  const state = f.state.trim().toUpperCase();
  if (!name) errors.name = "Name is required.";
  else if (name.length > MAX_NAME) errors.name = `Keep the name under ${MAX_NAME} characters.`;
  if (!/^[A-Z]{2}$/.test(state)) errors.state = "Use a 2-letter state code, e.g. CA.";
  const searchPlaces = splitPlaces(f.searchPlaces);
  if (searchPlaces.length === 0) errors.searchPlaces = "Add at least one search place, e.g. Oakland, CA.";
  else if (tooLong(searchPlaces)) errors.searchPlaces = `Each search place must be under ${MAX_NAME} characters.`;
  if (f.zones.length === 0) errors.zones = "Add at least one zone.";

  const ids = new Map<string, string>();
  const zones: TerritoryZone[] = [];
  for (const z of f.zones) {
    const ze: Partial<Record<ZoneField, string>> = {};
    const zname = z.name.trim();
    const id = (z.id.trim() ? slugify(z.id) : slugify(zname)) || "";
    if (!zname) ze.name = "Zone name is required.";
    else if (zname.length > MAX_NAME) ze.name = `Keep the zone name under ${MAX_NAME} characters.`;
    if (!id) ze.id = "Zone id is required.";
    else if (ids.has(id)) ze.id = `Duplicate zone id "${id}".`;
    else ids.set(id, z.key);
    const zips = splitList(z.zips);
    const badZip = zips.find((x) => !ZIP_RE.test(x));
    if (badZip) ze.zips = `"${badZip}" is not a 5-digit ZIP code.`;
    const cities = splitList(z.cities);
    const neighborhoods = splitList(z.neighborhoods);
    if (tooLong(cities)) ze.cities = `Each city must be under ${MAX_NAME} characters.`;
    if (tooLong(neighborhoods)) ze.neighborhoods = `Each neighborhood must be under ${MAX_NAME} characters.`;
    if (z.notes.trim().length > MAX_NOTES) ze.notes = `Keep notes under ${MAX_NOTES} characters.`;
    const poly = parsePolygon(z.polygon);
    if (poly.error) ze.polygon = poly.error;
    else if (poly.polygon && poly.polygon.length > MAX_POLYGON_POINTS) ze.polygon = `Use at most ${MAX_POLYGON_POINTS} points.`;
    if (!poly.polygon && zips.length === 0 && neighborhoods.length === 0 && !ze.polygon) {
      ze.zips = "Add ZIP codes, neighborhoods or a polygon. A city alone cannot verify a site.";
    }
    if (Object.keys(ze).length) errors.zone[z.key] = ze;
    const zone: TerritoryZone = { id, name: zname, zips, cities, neighborhoods };
    if (poly.polygon) zone.polygon = poly.polygon;
    if (z.notes.trim()) zone.notes = z.notes.trim();
    zones.push(zone);
  }

  if (hasErrors(errors)) return { config: null, errors };
  return {
    config: { id: f.id || slugify(name) || "territory", name, state, searchPlaces, zones },
    errors,
  };
}

/**
 * Map zod-style issues from a 400 response (details: [{ path: ["territory","zones",0,"zips"], message }]) onto
 * form fields. Unplaceable issues become the form-level message.
 */
export function serverIssuesToErrors(details: unknown, f: TerritoryForm, fallback: string): TerritoryErrors {
  const errors = emptyErrors();
  const issues = flattenIssues(Array.isArray(details) ? details : []);
  const loose: string[] = [];
  for (const raw of issues) {
    if (!raw || typeof raw !== "object") continue;
    const issue = raw as { path?: unknown; message?: unknown };
    const message = typeof issue.message === "string" ? issue.message : "Invalid value";
    const path = (Array.isArray(issue.path) ? issue.path : []).filter((p) => typeof p === "string" || typeof p === "number") as (string | number)[];
    const rel = path[0] === "territory" ? path.slice(1) : path;
    const [head, idx, field] = rel;
    if (head === "zones" && typeof idx === "number" && f.zones[idx]) {
      const key = f.zones[idx].key;
      const zf: ZoneField = (["id", "name", "zips", "cities", "neighborhoods", "polygon", "notes"] as const).includes(field as ZoneField)
        ? (field as ZoneField)
        : "name";
      errors.zone[key] = { ...(errors.zone[key] ?? {}), [zf]: message };
    } else if (head === "name" || head === "state" || head === "searchPlaces") {
      errors[head] = message;
    } else if (head === "zones") {
      errors.zones = message;
    } else {
      loose.push(message);
    }
  }
  if (loose.length || !hasErrors(errors)) errors.form = loose.length ? loose.join(" ") : fallback;
  return errors;
}

/**
 * The route accepts either { territory } or a bare config (a zod union), so a failed save reports one
 * "invalid_union" issue holding the issues of each branch. Use the branch for the { territory } body we send.
 */
export function flattenIssues(issues: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const raw of issues) {
    const issue = (raw && typeof raw === "object" ? raw : {}) as { code?: unknown; errors?: unknown; unionErrors?: unknown };
    const branches: unknown[][] = Array.isArray(issue.errors)
      ? issue.errors.filter((b): b is unknown[] => Array.isArray(b))
      : Array.isArray(issue.unionErrors)
        ? issue.unionErrors.map((u) => (u && typeof u === "object" && Array.isArray((u as { issues?: unknown }).issues) ? (u as { issues: unknown[] }).issues : []))
        : [];
    if (issue.code === "invalid_union" && branches.length) {
      const aboutTerritory = (b: unknown[]) =>
        b.some((i) => !!i && typeof i === "object" && Array.isArray((i as { path?: unknown }).path) && (i as { path: unknown[] }).path[0] === "territory");
      const chosen = branches.find(aboutTerritory) ?? [...branches].sort((a, b) => a.length - b.length)[0];
      out.push(...flattenIssues(chosen));
    } else {
      out.push(raw);
    }
  }
  return out;
}

/** Re-check count from a PUT response, tolerating field-name differences. */
export function recheckedCount(res: unknown): number | null {
  if (!res || typeof res !== "object") return null;
  const o = res as Record<string, unknown>;
  for (const k of ["rechecked", "recheckedFacilities", "facilitiesRechecked", "recheckedCount"]) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (v && typeof v === "object" && typeof (v as { count?: unknown }).count === "number") return (v as { count: number }).count;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Zone summary (shown before any editing)                             */
/* ------------------------------------------------------------------ */

/** "4 · 94607, 94606, 94612 …" — count plus the first three. */
export function listPreview(values: string[], max = 3): string {
  if (!values.length) return "";
  const head = values.slice(0, max).join(", ");
  return `${values.length} · ${head}${values.length > max ? " …" : ""}`;
}

/** One summary row per zone, read from the form strings (the configured values until edited). */
export function zoneSummary(z: ZoneForm): { name: string; zips: string; neighborhoods: string; polygon: string } {
  const poly = parsePolygon(z.polygon);
  const zips = splitList(z.zips);
  const hoods = splitList(z.neighborhoods);
  return {
    name: z.name.trim() || "Unnamed zone",
    zips: listPreview(zips) || "None",
    neighborhoods: listPreview(hoods) || "None",
    polygon: poly.polygon ? `Yes · ${`${poly.polygon.length} point${poly.polygon.length === 1 ? "" : "s"}`}` : poly.error ? "Needs a fix" : "No",
  };
}
