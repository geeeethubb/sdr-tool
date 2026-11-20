import { describe, expect, it } from "vitest";
import type { TerritoryConfig } from "@/lib/types";
import {
  blankZone,
  fromForm,
  hasErrors,
  parsePolygon,
  polygonToText,
  recheckedCount,
  serverIssuesToErrors,
  joinPlaces,
  slugify,
  splitList,
  splitPlaces,
  toForm,
} from "@/components/settings/territoryForm";

const TERRITORY: TerritoryConfig = {
  id: "east-bay-waterfront",
  name: "East Bay waterfront",
  state: "CA",
  searchPlaces: ["Oakland, CA", "Alameda, CA"],
  zones: [
    {
      id: "oakland-alameda-estuary",
      name: "Oakland–Alameda estuary",
      zips: ["94607", "94606"],
      cities: ["Oakland"],
      neighborhoods: ["Jack London Square"],
      polygon: [
        [37.8, -122.29],
        [37.78, -122.25],
        [37.76, -122.27],
      ],
    },
    { id: "alameda-point", name: "Alameda Point", zips: ["94501"], cities: ["Alameda"], neighborhoods: ["Alameda Point"], notes: "Former NAS" },
  ],
};

describe("splitList", () => {
  it("splits on commas, semicolons and newlines, trims and dedupes case-insensitively", () => {
    expect(splitList(" 94607, 94606 ;\n94607 ,, ")).toEqual(["94607", "94606"]);
    expect(splitList("Jack London  Square, jack london square")).toEqual(["Jack London Square"]);
    expect(splitList("")).toEqual([]);
  });
});

describe("splitPlaces / joinPlaces", () => {
  it("keeps 'Oakland, CA' intact: places are separated by semicolons or new lines", () => {
    expect(splitPlaces("Oakland, CA; Alameda Point\nEmeryville, CA;; oakland, ca")).toEqual(["Oakland, CA", "Alameda Point", "Emeryville, CA"]);
    expect(splitPlaces(joinPlaces(["Oakland, CA", "Alameda, CA"]))).toEqual(["Oakland, CA", "Alameda, CA"]);
  });
});

describe("slugify", () => {
  it("makes ids from names with dashes and accents removed", () => {
    expect(slugify("Oakland–Alameda estuary")).toBe("oakland-alameda-estuary");
    expect(slugify("  West Berkeley (industrial) ")).toBe("west-berkeley-industrial");
    expect(slugify("Café Row")).toBe("cafe-row");
  });
});

describe("parsePolygon", () => {
  it("accepts blank as no polygon", () => {
    expect(parsePolygon("  ")).toEqual({});
  });
  it("parses [lat, lng] pairs", () => {
    expect(parsePolygon("[[37.8,-122.29],[37.78,-122.25],[37.76,-122.27]]").polygon).toHaveLength(3);
  });
  it("rejects bad JSON, wrong shapes and too few points", () => {
    expect(parsePolygon("[[37.8,-122.29]").error).toMatch(/JSON/);
    expect(parsePolygon('{"a":1}').error).toMatch(/array/);
    expect(parsePolygon("[[37.8,-122.29],[1]]").error).toMatch(/Point 2/);
    expect(parsePolygon('[[37.8,"x"],[1,2],[3,4]]').error).toMatch(/Point 1/);
    expect(parsePolygon("[[37.8,-122.29],[37.78,-122.25]]").error).toMatch(/at least 3/);
  });
  it("a closing point equal to the first does not count toward the minimum", () => {
    expect(parsePolygon("[[1,2],[3,4],[1,2]]").error).toMatch(/at least 3/);
    expect(parsePolygon("[[1,2],[3,4],[5,6],[1,2]]").polygon).toHaveLength(4);
  });
  it("detects swapped [lng, lat] order", () => {
    expect(parsePolygon("[[-122.29,37.8],[-122.25,37.78],[-122.27,37.76]]").error).toMatch(/longitude/);
    expect(parsePolygon("[[95,200],[1,2],[3,4]]").error).toMatch(/latitude/);
    expect(parsePolygon("[[45,200],[1,2],[3,4]]").error).toMatch(/longitude must be/);
  });
});

describe("toForm / fromForm", () => {
  it("round-trips a territory", () => {
    const form = toForm(TERRITORY);
    expect(form.zones[0].zips).toBe("94607, 94606");
    expect(form.zones[0].polygon).toBe(polygonToText(TERRITORY.zones[0].polygon));
    const { config, errors } = fromForm(form);
    expect(hasErrors(errors)).toBe(false);
    expect(config).toEqual(TERRITORY);
  });

  it("validates name, state, places and zones inline", () => {
    const form = toForm(TERRITORY);
    form.name = " ";
    form.state = "Cal";
    form.searchPlaces = "";
    form.zones[0].zips = "94607, 9460";
    form.zones[1].polygon = "[[1,2]]";
    const { config, errors } = fromForm(form);
    expect(config).toBeNull();
    expect(errors.name).toBeDefined();
    expect(errors.state).toMatch(/2-letter/);
    expect(errors.searchPlaces).toBeDefined();
    expect(errors.zone[form.zones[0].key].zips).toMatch(/9460/);
    expect(errors.zone[form.zones[1].key].polygon).toMatch(/at least 3/);
  });

  it("matches the server limits: 5-digit ZIPs and 80-character names", () => {
    const form = toForm(TERRITORY);
    form.zones[0].zips = "94607-1234";
    form.zones[1].name = "x".repeat(81);
    const { errors } = fromForm(form);
    expect(errors.zone[form.zones[0].key].zips).toMatch(/5-digit/);
    expect(errors.zone[form.zones[1].key].name).toMatch(/80/);
  });

  it("normalizes the state code to upper case", () => {
    const form = toForm(TERRITORY);
    form.state = "ca";
    expect(fromForm(form).config?.state).toBe("CA");
  });

  it("derives new zone ids from names and rejects duplicates", () => {
    const form = toForm(TERRITORY);
    const z = blankZone();
    z.name = "Alameda Point";
    z.zips = "94501";
    form.zones.push(z);
    const { errors } = fromForm(form);
    expect(errors.zone[z.key].id).toMatch(/Duplicate/);
    z.name = "West Berkeley";
    z.zips = "94710";
    const ok = fromForm(form);
    expect(ok.config?.zones[2].id).toBe("west-berkeley");
  });

  it("a zone with only a city cannot verify a site", () => {
    const form = toForm(TERRITORY);
    const z = blankZone();
    z.name = "Emeryville";
    z.cities = "Emeryville";
    form.zones.push(z);
    const { errors } = fromForm(form);
    expect(errors.zone[z.key].zips).toMatch(/city alone/);
  });

  it("requires at least one zone", () => {
    const form = toForm(TERRITORY);
    form.zones = [];
    expect(fromForm(form).errors.zones).toBeDefined();
  });
});

describe("serverIssuesToErrors", () => {
  it("maps zod issue paths onto fields", () => {
    const form = toForm(TERRITORY);
    const errors = serverIssuesToErrors(
      [
        { path: ["territory", "zones", 1, "zips", 0], message: "Invalid ZIP" },
        { path: ["territory", "name"], message: "Too long" },
        { path: ["territory", "zones", 0, "polygon"], message: "Self-intersecting" },
      ],
      form,
      "Invalid request",
    );
    expect(errors.zone[form.zones[1].key].zips).toBe("Invalid ZIP");
    expect(errors.zone[form.zones[0].key].polygon).toBe("Self-intersecting");
    expect(errors.name).toBe("Too long");
    expect(errors.form).toBeUndefined();
  });

  it("unwraps the zod union reported for the { territory } body", () => {
    const form = toForm(TERRITORY);
    const errors = serverIssuesToErrors(
      [
        {
          code: "invalid_union",
          path: [],
          message: "Invalid input",
          errors: [
            [{ code: "invalid_format", path: ["territory", "zones", 0, "zips", 1], message: "ZIP codes are five digits" }],
            [
              { code: "invalid_type", path: ["id"], message: "Required" },
              { code: "invalid_type", path: ["name"], message: "Required" },
            ],
          ],
        },
      ],
      form,
      "Invalid request",
    );
    expect(errors.zone[form.zones[0].key].zips).toBe("ZIP codes are five digits");
    expect(errors.name).toBeUndefined();
    expect(errors.form).toBeUndefined();
  });

  it("falls back to a form-level message", () => {
    const form = toForm(TERRITORY);
    expect(serverIssuesToErrors(undefined, form, "Invalid request").form).toBe("Invalid request");
    expect(serverIssuesToErrors([{ path: ["updatedAt"], message: "Stale" }], form, "x").form).toBe("Stale");
  });
});

describe("recheckedCount", () => {
  it("reads the re-check count from the save response", () => {
    expect(recheckedCount({ territory: TERRITORY, updatedAt: "x", rechecked: 7 })).toBe(7);
    expect(recheckedCount({ recheckedFacilities: 0 })).toBe(0);
    expect(recheckedCount({ territory: TERRITORY })).toBeNull();
    expect(recheckedCount(null)).toBeNull();
  });
});
