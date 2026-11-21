/**
 * Editable territory configuration and facility territory checks.
 *
 * A facility is inside the territory when its geocoded point falls in a zone polygon, or — without
 * coordinates — when its STREET address carries a zone ZIP or a verified zone neighborhood. A city alone
 * (e.g. a headquarters city) never verifies a site: it stays "unverified" and is excluded from East Bay lists.
 */
import { z } from "zod";
import type { DB } from "../db";
import type { TerritoryCheck, TerritoryConfig, TerritoryZone } from "../types";
import { nowIso } from "../util/ids";
import { stateCode } from "./extract";
import type { AddressLike, Geocoder } from "./types";

/* ------------------------------------------------------------------ */
/* Default territory                                                   */
/* ------------------------------------------------------------------ */

/** Default East Bay waterfront territory: Oakland–Alameda estuary, Alameda Point, Emeryville, West Berkeley (+ nearby industrial blocks). */
export const DEFAULT_TERRITORY: TerritoryConfig = {
  id: "east-bay-waterfront",
  name: "East Bay waterfront",
  state: "CA",
  zones: [
    {
      id: "oakland-alameda-estuary",
      name: "Oakland–Alameda estuary",
      zips: ["94607", "94606", "94601"],
      cities: ["Oakland"],
      neighborhoods: [
        "Jack London Square",
        "Jack London District",
        "West Oakland",
        "Port of Oakland",
        "Embarcadero",
        "Brooklyn Basin",
        "Fruitvale",
        "Jingletown",
        "Kennedy Tract",
        "Oakland Estuary",
      ],
      // Port of Oakland and West Oakland east along the estuary to the High Street bridge (both shores).
      polygon: [
        [37.835, -122.34],
        [37.833, -122.288],
        [37.815, -122.268],
        [37.805, -122.255],
        [37.793, -122.23],
        [37.78, -122.212],
        [37.764, -122.212],
        [37.768, -122.245],
        [37.782, -122.27],
        [37.79, -122.29],
        [37.792, -122.34],
      ],
      notes: "Port of Oakland, West Oakland, Jack London Square, Brooklyn Basin and the Fruitvale/Jingletown estuary blocks.",
    },
    {
      id: "alameda-point",
      name: "Alameda Point",
      zips: ["94501"],
      cities: ["Alameda"],
      neighborhoods: ["Alameda Point", "West End", "Marina Village", "Northern Waterfront"],
      // Former naval air station, West End and the northern waterfront of Alameda.
      polygon: [
        [37.7915, -122.34],
        [37.7895, -122.29],
        [37.781, -122.27],
        [37.77, -122.26],
        [37.76, -122.275],
        [37.765, -122.3],
        [37.77, -122.34],
      ],
      notes: "Alameda Point (W. Tower Ave industrial blocks), West End, Marina Village and the Northern Waterfront.",
    },
    {
      id: "emeryville",
      name: "Emeryville",
      zips: ["94608"],
      cities: ["Emeryville", "Oakland"],
      neighborhoods: ["Emeryville", "Park Avenue District", "Hollis Street"],
      polygon: [
        [37.849, -122.315],
        [37.849, -122.278],
        [37.833, -122.278],
        [37.833, -122.315],
      ],
      notes: "Emeryville including the Park Avenue District and Hollis Street industrial blocks.",
    },
    {
      id: "west-berkeley",
      name: "West Berkeley",
      zips: ["94710", "94702"],
      cities: ["Berkeley"],
      neighborhoods: ["West Berkeley", "Gilman District", "Fourth Street", "Ocean View", "Aquatic Park"],
      polygon: [
        [37.881, -122.32],
        [37.881, -122.288],
        [37.849, -122.278],
        [37.849, -122.315],
      ],
      notes: "West Berkeley industrial area and the San Pablo Avenue industrial corridor (94702).",
    },
  ],
  searchPlaces: [
    "Oakland, CA",
    "Alameda, CA",
    "Emeryville, CA",
    "Berkeley, CA",
    "Alameda Point",
    "Jack London Square Oakland",
    "West Berkeley",
  ],
};

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const trimmed = z.string().transform((s) => s.replace(/\s+/g, " ").trim());
const nonEmpty = trimmed.pipe(z.string().min(1, "Required"));
const point = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]);

const zoneSchema = z.object({
  id: nonEmpty.pipe(z.string().max(80).regex(/^[a-z0-9][a-z0-9_-]*$/i, "Zone id: letters, digits, - and _ only")),
  name: nonEmpty.pipe(z.string().max(120)),
  polygon: z.array(point).min(3, "A polygon needs at least 3 points").optional().nullable(),
  zips: z.array(trimmed.pipe(z.string().regex(/^\d{5}$/, "ZIP codes must be 5 digits"))).default([]),
  cities: z.array(trimmed).default([]),
  neighborhoods: z.array(trimmed).default([]),
  notes: z.string().optional().nullable(),
});

export const territorySchema = z
  .object({
    id: nonEmpty.pipe(z.string().max(80)),
    name: nonEmpty.pipe(z.string().max(120)),
    state: nonEmpty.pipe(z.string().max(30)),
    zones: z.array(zoneSchema).min(1, "At least one zone is required"),
    searchPlaces: z.array(trimmed).default([]),
  })
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    cfg.zones.forEach((zn, i) => {
      const id = zn.id.toLowerCase();
      if (seen.has(id)) ctx.addIssue({ code: "custom", path: ["zones", i, "id"], message: `Duplicate zone id "${zn.id}"` });
      seen.add(id);
    });
    if (!stateCode(cfg.state)) ctx.addIssue({ code: "custom", path: ["state"], message: `Unknown US state "${cfg.state}"` });
  });

const uniq = (xs: string[]) => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of xs) {
    const k = x.toLowerCase();
    if (x && !seen.has(k)) {
      seen.add(k);
      out.push(x);
    }
  }
  return out;
};

/** Validate and normalize an edited territory. Throws a ZodError (→ HTTP 400 via handle()) when invalid. */
export function validateTerritory(input: unknown): TerritoryConfig {
  const cfg = territorySchema.parse(input);
  return {
    id: cfg.id,
    name: cfg.name,
    state: stateCode(cfg.state)!,
    zones: cfg.zones.map((zn) => {
      const zone: TerritoryZone = {
        id: zn.id,
        name: zn.name,
        zips: uniq(zn.zips),
        cities: uniq(zn.cities),
        neighborhoods: uniq(zn.neighborhoods),
      };
      if (zn.polygon && zn.polygon.length >= 3) zone.polygon = zn.polygon.map(([a, b]) => [a, b] as [number, number]);
      if (zn.notes && zn.notes.trim()) zone.notes = zn.notes.trim();
      return zone;
    }),
    searchPlaces: uniq(cfg.searchPlaces),
  };
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

/** Ray-casting point-in-polygon; polygon points are [lat, lng]. */
export function pointInPolygon(lat: number, lng: number, polygon: [number, number][]): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function norm(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function cityKey(city: string | null | undefined): string {
  return norm(city).replace(/^city of /, "");
}

function containsPhrase(hay: string, phrase: string): boolean {
  const p = norm(phrase);
  return !!p && ` ${norm(hay)} `.includes(` ${p} `);
}

function place(addr: AddressLike): string {
  const city = (addr.city ?? "").trim();
  const st = (addr.state ?? "").trim();
  return [city, st].filter(Boolean).join(", ") || "This location";
}

function fmtCoord(n: number): string {
  return n.toFixed(4);
}

function inside(method: TerritoryCheck["method"], zone: TerritoryZone, evidence: string): TerritoryCheck {
  return { status: "inside", method, zoneId: zone.id, zoneName: zone.name, evidence };
}

function notInside(status: "outside" | "unverified", method: TerritoryCheck["method"], evidence: string): TerritoryCheck {
  return { status, method, zoneId: null, zoneName: null, evidence };
}

/**
 * Geocoded point-in-polygon when lat/lng are known; otherwise a street address whose ZIP/neighborhood is in a zone.
 * A city alone (e.g. a headquarters city) is never enough: it returns "unverified".
 */
export function checkTerritory(addr: AddressLike, cfg: TerritoryConfig): TerritoryCheck {
  const zones = cfg.zones ?? [];
  const lat = addr.lat;
  const lng = addr.lng;

  // 1. Geocoded point → polygons (authoritative when every zone has a boundary).
  if (typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)) {
    const withPolygon = zones.filter((zn) => zn.polygon && zn.polygon.length >= 3);
    const hit = withPolygon.find((zn) => pointInPolygon(lat, lng, zn.polygon!));
    if (hit) return inside("geocode", hit, `Geocoded ${fmtCoord(lat)}, ${fmtCoord(lng)} is inside the ${hit.name} boundary`);
    if (withPolygon.length && withPolygon.length === zones.length) {
      return notInside("outside", "geocode", `Geocoded ${fmtCoord(lat)}, ${fmtCoord(lng)} is outside every ${cfg.name} zone boundary`);
    }
    // Some zones have no polygon: fall through to the address rules for them.
  }

  const line = (addr.line ?? "").trim();
  const city = (addr.city ?? "").trim();
  const stRaw = (addr.state ?? "").trim();
  const st = stRaw ? stateCode(stRaw) ?? stRaw.toUpperCase() : null;
  const zip5 = (addr.zip ?? "").trim().match(/^\d{5}/)?.[0] ?? null;
  const cfgState = stateCode(cfg.state) ?? cfg.state.toUpperCase();
  const cityZones = city ? zones.filter((zn) => zn.cities.some((c) => cityKey(c) === cityKey(city))) : [];
  const stateOutside = !!st && st !== cfgState;

  // 2. No street line: never verified by a city/ZIP alone.
  if (!line) {
    if (stateOutside) return notInside("outside", "none", `${place(addr)} is outside ${cfg.name}`);
    if (city) {
      if (cityZones.length) {
        return notInside("unverified", "none", `Only a city is known (${city}) — a headquarters city alone does not verify the site`);
      }
      return notInside("outside", "none", `${place(addr)} is outside ${cfg.name}`);
    }
    if (zip5) {
      const zipZone = zones.find((zn) => zn.zips.includes(zip5));
      return zipZone
        ? notInside("unverified", "none", `Only a ZIP is known (${zip5}) — add the street address to verify the site`)
        : notInside("outside", "none", `ZIP ${zip5} is outside ${cfg.name}`);
    }
    return notInside("unverified", "none", "No site address is known yet");
  }

  // 3. Street address rules.
  if (stateOutside) return notInside("outside", "address", `${place(addr)} is outside ${cfg.name} (${cfgState} only)`);

  const zipZone = zip5 ? zones.find((zn) => zn.zips.includes(zip5)) ?? null : null;
  const anyZoneCity = !city || zones.some((zn) => zn.cities.some((c) => cityKey(c) === cityKey(city)));
  const hay = `${line} ${city}`;
  const hoodZone =
    zones.map((zn) => ({ zn, hood: zn.neighborhoods.find((h) => containsPhrase(hay, h)) })).find((x) => !!x.hood) ?? null;

  if (zipZone) {
    if (!anyZoneCity) {
      return notInside(
        "unverified",
        "address",
        `ZIP ${zip5} is in the ${zipZone.name} zone but ${city} is not a ${cfg.name} city — verify the address`,
      );
    }
    return inside("address", zipZone, `Street address ${line} in ZIP ${zip5} (${zipZone.name})`);
  }
  if (city && !anyZoneCity) return notInside("outside", "address", `${place(addr)} is outside ${cfg.name}`);
  if (hoodZone) return inside("address", hoodZone.zn, `Street address ${line} is in ${hoodZone.hood} (${hoodZone.zn.name})`);
  if (zip5) return notInside("outside", "address", `ZIP ${zip5} is not in any ${cfg.name} zone`);
  if (city) {
    return notInside(
      "unverified",
      "address",
      `Street address in ${city} without a ZIP or a verified neighborhood — add the ZIP or geocode it to verify`,
    );
  }
  return notInside("unverified", "address", "Street address without a city or ZIP — add them to verify the site");
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

/** Active (default) territory from the territories table. */
export function getActiveTerritory(db: DB): TerritoryConfig {
  const row = db
    .prepare(`SELECT id, config_json FROM territories WHERE is_default = 1 ORDER BY updated_at DESC LIMIT 1`)
    .get() as { id: string; config_json: string } | undefined;
  if (!row) return DEFAULT_TERRITORY;
  try {
    return validateTerritory(JSON.parse(row.config_json));
  } catch (e) {
    console.warn(`[territory] stored territory ${row.id} is invalid; using the default (${(e as Error).message?.slice(0, 200)})`);
    return DEFAULT_TERRITORY;
  }
}

/** Insert the territory row when missing (so facilities.territory_id can reference it). Never overwrites an edited row. */
export function ensureTerritoryRow(db: DB, cfg: TerritoryConfig): void {
  const exists = db.prepare(`SELECT 1 FROM territories WHERE id = ?`).get(cfg.id);
  if (exists) return;
  const hasDefault = !!db.prepare(`SELECT 1 FROM territories WHERE is_default = 1 LIMIT 1`).get();
  const now = nowIso();
  db.prepare(
    `INSERT INTO territories (id, name, config_json, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  ).run(cfg.id, cfg.name, JSON.stringify(cfg), hasDefault ? 0 : 1, now, now);
}

/** Validate + persist an edited territory and re-check every facility against it. Returns facilities re-checked. */
export function saveTerritory(db: DB, cfg: TerritoryConfig): { updatedAt: string; rechecked: number } {
  const valid = validateTerritory(cfg);
  const updatedAt = nowIso();
  let rechecked = 0;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO territories (id, name, config_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, config_json = excluded.config_json, is_default = 1, updated_at = excluded.updated_at`,
    ).run(valid.id, valid.name, JSON.stringify(valid), updatedAt, updatedAt);
    db.prepare(`UPDATE territories SET is_default = 0 WHERE id <> ? AND is_default = 1`).run(valid.id);
    rechecked = recheckAllFacilities(db, valid);
  }).immediate();
  return { updatedAt, rechecked };
}

interface FacilityAddrRow {
  id: string;
  address_line: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  lat: number | null;
  lng: number | null;
}

function persistCheck(db: DB, facilityId: string, cfg: TerritoryConfig, check: TerritoryCheck, at: string): void {
  db.prepare(
    `UPDATE facilities SET territory_id = ?, territory_status = ?, territory_method = ?, territory_zone = ?,
       territory_evidence = ?, territory_checked_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(cfg.id, check.status, check.method, check.zoneName ?? check.zoneId ?? null, check.evidence, at, at, facilityId);
}

/** Check a facility (optionally geocoding first) and persist territory_* columns. */
export async function applyTerritory(db: DB, facilityId: string, cfg: TerritoryConfig, geocoder: Geocoder | null): Promise<TerritoryCheck> {
  const row = db
    .prepare(`SELECT id, address_line, city, state, zip, lat, lng FROM facilities WHERE id = ?`)
    .get(facilityId) as FacilityAddrRow | undefined;
  if (!row) throw new Error(`Facility ${facilityId} not found`);
  let lat = row.lat;
  let lng = row.lng;
  if (geocoder && row.address_line && row.address_line.trim() && (lat == null || lng == null)) {
    try {
      const g = await geocoder.geocode({ line: row.address_line, city: row.city, state: row.state, zip: row.zip });
      if (g && Number.isFinite(g.lat) && Number.isFinite(g.lng)) {
        lat = g.lat;
        lng = g.lng;
        db.prepare(`UPDATE facilities SET lat = ?, lng = ?, updated_at = ? WHERE id = ? AND (lat IS NULL OR lng IS NULL)`).run(lat, lng, nowIso(), facilityId);
      }
    } catch (e) {
      console.warn(`[territory] geocoding failed for facility ${facilityId}; using address rules (${(e as Error)?.message ?? e})`);
    }
  }
  const check = checkTerritory({ line: row.address_line, city: row.city, state: row.state, zip: row.zip, lat, lng }, cfg);
  ensureTerritoryRow(db, cfg);
  persistCheck(db, facilityId, cfg, check, nowIso());
  return check;
}

/** Synchronous re-check of all facilities with stored coordinates/addresses (no network). */
export function recheckAllFacilities(db: DB, cfg: TerritoryConfig): number {
  const rows = db.prepare(`SELECT id, address_line, city, state, zip, lat, lng FROM facilities`).all() as FacilityAddrRow[];
  if (!rows.length) return 0;
  const at = nowIso();
  db.transaction(() => {
    ensureTerritoryRow(db, cfg);
    for (const r of rows) {
      const check = checkTerritory({ line: r.address_line, city: r.city, state: r.state, zip: r.zip, lat: r.lat, lng: r.lng }, cfg);
      persistCheck(db, r.id, cfg, check, at);
    }
  }).immediate();
  return rows.length;
}
