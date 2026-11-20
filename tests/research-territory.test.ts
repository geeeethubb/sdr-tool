import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { openDb, type DB } from "@/lib/db";
import { upsertFacility } from "@/lib/repo";
import type { TerritoryConfig } from "@/lib/types";
import {
  DEFAULT_TERRITORY,
  applyTerritory,
  checkTerritory,
  ensureTerritoryRow,
  getActiveTerritory,
  pointInPolygon,
  recheckAllFacilities,
  saveTerritory,
  validateTerritory,
} from "@/lib/research/territory";
import { FixtureGeocoder } from "@/lib/research/fixtureProvider";
import type { Geocoder } from "@/lib/research/types";

const T = DEFAULT_TERRITORY;

/** Saved East Bay sample sites (corpus.json addresses) with approximate coordinates. */
const SITES = [
  { name: "Peerless", line: "260 Oak Street", city: "Oakland", zip: "94607", lat: 37.7956, lng: -122.266, zone: "oakland-alameda-estuary" },
  { name: "Firebrand", line: "707 W. Tower Avenue, Suite A", city: "Alameda", zip: "94501", lat: 37.784, lng: -122.301, zone: "alameda-point" },
  { name: "Almanac", line: "651 W. Tower Ave.", city: "Alameda", zip: "94501", lat: 37.7836, lng: -122.303, zone: "alameda-point" },
  { name: "McLaughlin", line: "6355 Hollis St", city: "Emeryville", zip: "94608", lat: 37.8455, lng: -122.2903, zone: "emeryville" },
  { name: "TCHO", line: "3100 San Pablo Avenue, Suite 170", city: "Berkeley", zip: "94702", lat: 37.853, lng: -122.288, zone: "west-berkeley" },
];

const OUTSIDE_POINTS = [
  { name: "Oakland hills", lat: 37.82, lng: -122.21 },
  { name: "Newark, CA", lat: 37.53, lng: -122.04 },
  { name: "Fairfield, CA", lat: 38.25, lng: -122.04 },
  { name: "Reno, NV", lat: 39.65, lng: -119.85 },
];

describe("DEFAULT_TERRITORY", () => {
  it("defines the four East Bay waterfront zones with ZIPs, cities, neighborhoods and polygons", () => {
    expect(T).toMatchObject({ id: "east-bay-waterfront", name: "East Bay waterfront", state: "CA" });
    expect(T.zones.map((z) => z.id)).toEqual(["oakland-alameda-estuary", "alameda-point", "emeryville", "west-berkeley"]);
    const z = Object.fromEntries(T.zones.map((x) => [x.id, x]));
    expect(z["oakland-alameda-estuary"].zips).toEqual(["94607", "94606", "94601"]);
    expect(z["oakland-alameda-estuary"].neighborhoods).toEqual(
      expect.arrayContaining(["Jack London Square", "West Oakland", "Port of Oakland", "Brooklyn Basin", "Fruitvale", "Jingletown", "Kennedy Tract"]),
    );
    expect(z["alameda-point"]).toMatchObject({ name: "Alameda Point", zips: ["94501"], cities: ["Alameda"] });
    expect(z.emeryville).toMatchObject({ zips: ["94608"], cities: ["Emeryville", "Oakland"] });
    expect(z["west-berkeley"]).toMatchObject({ name: "West Berkeley", zips: ["94710", "94702"], cities: ["Berkeley"] });
    for (const zone of T.zones) expect(zone.polygon!.length).toBeGreaterThanOrEqual(3);
    expect(T.searchPlaces).toEqual(["Oakland, CA", "Alameda, CA", "Emeryville, CA", "Berkeley, CA", "Alameda Point", "Jack London Square Oakland", "West Berkeley"]);
    expect(validateTerritory(T)).toEqual(T);
  });
});

describe("pointInPolygon", () => {
  it.each(SITES)("$name is inside its zone polygon only", (s) => {
    const containing = T.zones.filter((z) => pointInPolygon(s.lat, s.lng, z.polygon!)).map((z) => z.id);
    expect(containing).toEqual([s.zone]);
  });

  it.each(OUTSIDE_POINTS)("$name is outside every zone", (p) => {
    expect(T.zones.some((z) => pointInPolygon(p.lat, p.lng, z.polygon!))).toBe(false);
  });

  it("handles degenerate input", () => {
    expect(pointInPolygon(1, 1, [])).toBe(false);
    expect(pointInPolygon(NaN, 1, [[0, 0], [0, 2], [2, 2]])).toBe(false);
    expect(pointInPolygon(1, 1, [[0, 0], [0, 2], [2, 2], [2, 0]])).toBe(true);
  });
});

describe("checkTerritory", () => {
  it.each(SITES)("$name street address is inside by address rules", (s) => {
    const c = checkTerritory({ line: s.line, city: s.city, state: "CA", zip: s.zip }, T);
    expect(c.status).toBe("inside");
    expect(c.method).toBe("address");
    expect(c.zoneId).toBe(s.zone);
    expect(c.evidence).toContain(`ZIP ${s.zip}`);
    expect(c.evidence).toContain(c.zoneName!);
  });

  it.each(SITES)("$name geocoded point is inside by polygon", (s) => {
    const c = checkTerritory({ line: s.line, city: s.city, state: "CA", zip: s.zip, lat: s.lat, lng: s.lng }, T);
    expect(c).toMatchObject({ status: "inside", method: "geocode", zoneId: s.zone });
    expect(c.evidence).toMatch(/^Geocoded 37\.\d{4}, -122\.\d{4} is inside the .+ boundary$/);
  });

  it("Reno, Newark and Fairfield are outside (address, city-only and geocode)", () => {
    expect(checkTerritory({ line: "9480 N Virginia St.", city: "Reno", state: "NV", zip: "89506" }, T)).toMatchObject({
      status: "outside",
      method: "address",
      evidence: "Reno, NV is outside East Bay waterfront (CA only)",
    });
    expect(checkTerritory({ line: "2475 Courage Drive", city: "Fairfield", state: "CA", zip: "94533" }, T)).toMatchObject({
      status: "outside",
      evidence: "Fairfield, CA is outside East Bay waterfront",
    });
    expect(checkTerritory({ city: "Newark", state: "CA" }, T)).toMatchObject({
      status: "outside",
      method: "none",
      evidence: "Newark, CA is outside East Bay waterfront",
    });
    for (const p of OUTSIDE_POINTS) {
      expect(checkTerritory({ line: "1 Test St", city: "X", state: "CA", lat: p.lat, lng: p.lng }, T)).toMatchObject({ status: "outside", method: "geocode" });
    }
  });

  it("a headquarters city alone is unverified, never inside", () => {
    expect(checkTerritory({ city: "Oakland", state: "CA" }, T)).toEqual({
      status: "unverified",
      method: "none",
      zoneId: null,
      zoneName: null,
      evidence: "Only a city is known (Oakland) — a headquarters city alone does not verify the site",
    });
    expect(checkTerritory({ city: "Alameda", state: "California", zip: "94501" }, T).status).toBe("unverified");
    expect(checkTerritory({ zip: "94607" }, T).status).toBe("unverified");
    expect(checkTerritory({}, T)).toMatchObject({ status: "unverified", evidence: "No site address is known yet" });
  });

  it("street addresses: neighborhood fallback, out-of-zone ZIPs, missing ZIPs and conflicting data", () => {
    expect(checkTerritory({ line: "55 Water Street, Jack London Square", city: "Oakland", state: "CA" }, T)).toMatchObject({
      status: "inside",
      method: "address",
      zoneId: "oakland-alameda-estuary",
    });
    expect(checkTerritory({ line: "1 Kaiser Plaza", city: "Oakland", state: "CA", zip: "94612" }, T)).toMatchObject({
      status: "outside",
      evidence: "ZIP 94612 is not in any East Bay waterfront zone",
    });
    expect(checkTerritory({ line: "100 Broadway", city: "Oakland", state: "CA" }, T).status).toBe("unverified");
    expect(checkTerritory({ line: "55 Test Road", city: "Fresno", state: "CA", zip: "94607" }, T).status).toBe("unverified");
    expect(checkTerritory({ line: "1 Embarcadero Center", city: "San Francisco", state: "CA", zip: "94111" }, T).status).toBe("outside");
    expect(checkTerritory({ line: "1200 Embarcadero Fixture Way", city: "Oakland", state: "CA", zip: "94607-1234" }, T).zoneId).toBe("oakland-alameda-estuary");
  });

  it("falls back to address rules when a zone has no polygon", () => {
    const cfg: TerritoryConfig = { ...T, zones: T.zones.map((z) => (z.id === "emeryville" ? { ...z, polygon: undefined } : z)) };
    const c = checkTerritory({ line: "6355 Hollis St", city: "Emeryville", state: "CA", zip: "94608", lat: 37.8455, lng: -122.2903 }, cfg);
    expect(c).toMatchObject({ status: "inside", method: "address", zoneId: "emeryville" });
  });
});

describe("validateTerritory", () => {
  it("rejects duplicate zone ids, bad ZIPs, short polygons, unknown states and empty zones", () => {
    const bad = (mut: (c: TerritoryConfig) => TerritoryConfig) => () => validateTerritory(mut(structuredClone(T)));
    expect(bad((c) => ({ ...c, zones: [...c.zones, { ...c.zones[0] }] }))).toThrow(ZodError);
    expect(bad((c) => ({ ...c, zones: [{ ...c.zones[0], zips: ["9460"] }] }))).toThrow(ZodError);
    expect(bad((c) => ({ ...c, zones: [{ ...c.zones[0], polygon: [[37.8, -122.2], [37.7, -122.3]] }] }))).toThrow(ZodError);
    expect(bad((c) => ({ ...c, state: "Atlantis" }))).toThrow(ZodError);
    expect(bad((c) => ({ ...c, zones: [] }))).toThrow(ZodError);
    expect(bad((c) => ({ ...c, name: "  " }))).toThrow(ZodError);
  });

  it("normalizes: trims, dedupes, uppercases the state", () => {
    const v = validateTerritory({
      ...T,
      state: "california",
      zones: [{ id: "z1", name: "  Zone  one ", zips: ["94607", "94607", " 94608 "], cities: ["Oakland", "oakland"], neighborhoods: [] }],
      searchPlaces: ["Oakland, CA", "Oakland, CA"],
    });
    expect(v.state).toBe("CA");
    expect(v.zones[0]).toEqual({ id: "z1", name: "Zone one", zips: ["94607", "94608"], cities: ["Oakland"], neighborhoods: [] });
    expect(v.searchPlaces).toEqual(["Oakland, CA"]);
  });
});

describe("territory persistence", () => {
  let db: DB;
  let file: string;

  beforeEach(() => {
    file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
    db = openDb(file);
  });

  afterEach(() => {
    db.close();
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    vi.restoreAllMocks();
  });

  const facility = (name: string, a: { line?: string | null; city?: string | null; state?: string | null; zip?: string | null }) =>
    upsertFacility(db, { name, addressLine: a.line ?? null, city: a.city ?? null, state: a.state ?? null, zip: a.zip ?? null, provenance: "fixture" });

  const row = (id: string) =>
    db
      .prepare(`SELECT lat, lng, territory_id, territory_status, territory_method, territory_zone, territory_evidence, territory_checked_at FROM facilities WHERE id = ?`)
      .get(id) as Record<string, unknown>;

  it("getActiveTerritory falls back to the default and reads the stored default row", () => {
    expect(getActiveTerritory(db)).toEqual(T);
    const edited = { ...T, name: "East Bay waterfront (edited)" };
    db.prepare(`INSERT INTO territories (id, name, config_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`).run(
      T.id,
      edited.name,
      JSON.stringify(edited),
      "2026-11-18T00:00:00Z",
      "2026-11-18T00:00:00Z",
    );
    expect(getActiveTerritory(db).name).toBe("East Bay waterfront (edited)");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    db.prepare(`UPDATE territories SET config_json = '{"broken":true}' WHERE id = ?`).run(T.id);
    expect(getActiveTerritory(db)).toEqual(T);
  });

  it("applyTerritory persists address checks and creates the territory row it references", async () => {
    const id = facility("McLaughlin Coffee — Emeryville roastery", { line: "6355 Hollis St", city: "Emeryville", state: "CA", zip: "94608" });
    const c = await applyTerritory(db, id, T, null);
    expect(c).toMatchObject({ status: "inside", method: "address", zoneId: "emeryville" });
    expect(row(id)).toMatchObject({
      territory_id: T.id,
      territory_status: "inside",
      territory_method: "address",
      territory_zone: "Emeryville",
      territory_evidence: "Street address 6355 Hollis St in ZIP 94608 (Emeryville)",
      lat: null,
    });
    expect(row(id).territory_checked_at).toBeTruthy();
    expect(db.prepare(`SELECT is_default FROM territories WHERE id = ?`).get(T.id)).toEqual({ is_default: 1 });
  });

  it("applyTerritory geocodes a street address once and stores lat/lng", async () => {
    const id = facility("Firebrand — Alameda Point bakery", { line: "707 W. Tower Avenue, Suite A", city: "Alameda", state: "CA", zip: "94501" });
    const geocoder = new FixtureGeocoder();
    const spy = vi.spyOn(geocoder, "geocode");
    const c = await applyTerritory(db, id, T, geocoder);
    expect(c).toMatchObject({ status: "inside", method: "geocode", zoneId: "alameda-point" });
    expect(row(id)).toMatchObject({ lat: 37.784, lng: -122.301, territory_method: "geocode", territory_zone: "Alameda Point" });
    await applyTerritory(db, id, T, geocoder);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("applyTerritory never geocodes a city-only facility and survives geocoder failures", async () => {
    const hq = facility("Lakeshore Snacks HQ (Fixture)", { city: "Oakland", state: "CA" });
    const failing: Geocoder = {
      name: "census",
      geocode: vi.fn(async () => {
        throw new Error("boom");
      }),
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const c = await applyTerritory(db, hq, T, failing);
    expect(c.status).toBe("unverified");
    expect(failing.geocode).not.toHaveBeenCalled();
    const street = facility("Bayline Snack Works (Fixture)", { line: "1200 Embarcadero Fixture Way", city: "Oakland", state: "CA", zip: "94607" });
    const c2 = await applyTerritory(db, street, T, failing);
    expect(c2).toMatchObject({ status: "inside", method: "address" });
    await expect(applyTerritory(db, "fac_missing", T, null)).rejects.toThrow(/not found/);
  });

  it("saveTerritory persists an edit, keeps one default and re-checks every facility", async () => {
    const hollis = facility("McLaughlin", { line: "6355 Hollis St", city: "Emeryville", state: "CA", zip: "94608" });
    const oak = facility("Peerless", { line: "260 Oak Street", city: "Oakland", state: "CA", zip: "94607" });
    const reno = facility("Mary's Reno", { line: "9480 N Virginia St.", city: "Reno", state: "NV", zip: "89506" });
    const hq = facility("HQ only", { city: "Oakland", state: "CA" });
    ensureTerritoryRow(db, T);
    expect(recheckAllFacilities(db, T)).toBe(4);
    expect(row(hollis).territory_status).toBe("inside");
    expect(row(reno).territory_status).toBe("outside");
    expect(row(hq).territory_status).toBe("unverified");

    const edited: TerritoryConfig = { ...structuredClone(T), zones: T.zones.filter((z) => z.id !== "emeryville") };
    const r = saveTerritory(db, edited);
    expect(r.rechecked).toBe(4);
    expect(r.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(row(hollis)).toMatchObject({ territory_status: "outside", territory_zone: null });
    expect(row(oak)).toMatchObject({ territory_status: "inside", territory_zone: "Oakland–Alameda estuary" });
    expect(getActiveTerritory(db).zones.map((z) => z.id)).toEqual(["oakland-alameda-estuary", "alameda-point", "west-berkeley"]);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM territories WHERE is_default = 1`).get() as { n: number }).n).toBe(1);

    // A second territory saved becomes the only default.
    const other: TerritoryConfig = { ...structuredClone(T), id: "california-pilot", name: "California pilot" };
    saveTerritory(db, other);
    expect(getActiveTerritory(db).id).toBe("california-pilot");
    expect((db.prepare(`SELECT id FROM territories WHERE is_default = 1`).all() as { id: string }[]).map((x) => x.id)).toEqual(["california-pilot"]);
    expect(row(hollis)).toMatchObject({ territory_id: "california-pilot", territory_status: "inside" });
  });

  it("saveTerritory rejects invalid input without writing", () => {
    const before = db.prepare(`SELECT COUNT(*) AS n FROM territories`).get();
    expect(() => saveTerritory(db, { ...T, zones: [{ ...T.zones[0], zips: ["ABCDE"] }] })).toThrow(ZodError);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM territories`).get()).toEqual(before);
  });

  it("recheckAllFacilities uses stored coordinates (geocode method) without network", () => {
    const id = facility("Geocoded", { line: "1 Test St", city: "Oakland", state: "CA", zip: "94607" });
    db.prepare(`UPDATE facilities SET lat = 37.82, lng = -122.21 WHERE id = ?`).run(id); // Oakland hills
    recheckAllFacilities(db, T);
    expect(row(id)).toMatchObject({ territory_status: "outside", territory_method: "geocode" });
  });
});
