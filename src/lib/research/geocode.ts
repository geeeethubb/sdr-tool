/**
 * Optional US Census geocoder (GEOCODER=census, no key). Used only to place a facility's street address
 * inside or outside the territory polygons. Any failure returns null (with a warning) so territory checks
 * fall back to the ZIP / neighborhood address rules. A city alone is never geocoded.
 */
import type { GeocodeResult, Geocoder } from "./types";

export const CENSUS_GEOCODER_URL = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
export const CENSUS_TIMEOUT_MS = 8_000;

export interface CensusGeocoderOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  benchmark?: string;
}

/** One-line address "<line>, <city>, <state> <zip>" from the parts that are present. */
export function oneLineAddress(addr: { line: string; city?: string | null; state?: string | null; zip?: string | null }): string {
  const stateZip = [addr.state, addr.zip].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
  return [addr.line, addr.city ?? "", stateZip].map((x) => x.trim()).filter(Boolean).join(", ");
}

export class CensusGeocoder implements Geocoder {
  readonly name = "census" as const;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly benchmark: string;

  constructor(opts: CensusGeocoderOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
    this.timeoutMs = opts.timeoutMs ?? CENSUS_TIMEOUT_MS;
    this.benchmark = opts.benchmark ?? "Public_AR_Current";
  }

  async geocode(addr: { line: string; city?: string | null; state?: string | null; zip?: string | null }): Promise<GeocodeResult | null> {
    const line = (addr.line ?? "").trim();
    // Never geocode a city or ZIP alone: a centroid would wrongly "verify" a site.
    if (!line || !/\d/.test(line)) return null;
    if (!(addr.city ?? "").trim() && !(addr.zip ?? "").trim()) return null;
    const address = oneLineAddress({ ...addr, line });
    const params = new URLSearchParams({ address, benchmark: this.benchmark, format: "json" });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${CENSUS_GEOCODER_URL}?${params.toString()}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!res.ok) {
        console.warn(`[geocode] Census geocoder returned HTTP ${res.status}; using address rules`);
        return null;
      }
      const body = (await res.json()) as {
        result?: { addressMatches?: { matchedAddress?: string; coordinates?: { x?: number; y?: number } }[] };
      };
      const match = body?.result?.addressMatches?.[0];
      const x = Number(match?.coordinates?.x);
      const y = Number(match?.coordinates?.y);
      if (!match || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(y) > 90 || Math.abs(x) > 180) return null;
      return { lat: y, lng: x, matchedAddress: match.matchedAddress ?? address, provider: "census" };
    } catch (e) {
      const why = (e as { name?: string })?.name === "AbortError" ? `timed out after ${this.timeoutMs} ms` : ((e as Error)?.message ?? "error");
      console.warn(`[geocode] Census geocoder failed (${why}); using address rules`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

type G = typeof globalThis & { __sdrCensusGeocoder?: CensusGeocoder };

export function getGeocoder(env: NodeJS.ProcessEnv = process.env): Geocoder | null {
  if ((env.GEOCODER ?? "").trim().toLowerCase() !== "census") return null;
  const g = globalThis as G;
  if (!g.__sdrCensusGeocoder) g.__sdrCensusGeocoder = new CensusGeocoder();
  return g.__sdrCensusGeocoder;
}
