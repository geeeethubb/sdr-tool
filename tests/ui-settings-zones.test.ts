/**
 * Settings: a summary of the configured territory zones comes first; the territory details, each zone's editor and
 * the polygon coordinates open on demand (spec §5). Territory-save behavior itself is covered by
 * tests/ui-settings-territory.test.ts (form parsing and validation are unchanged).
 */
import { describe, expect, it } from "vitest";
import { listPreview, toForm, zoneSummary } from "../src/components/settings/territoryForm";
import { TERRITORY, TERRITORY_SETTINGS } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const load = () => tsxRenderer("src/components/settings/TerritoryEditor.tsx");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

describe("zone summary helpers", () => {
  it("previews a list as a count plus the first three", () => {
    expect(listPreview(["94607", "94606", "94612", "94601"])).toBe("4 · 94607, 94606, 94612 …");
    expect(listPreview(["94501"])).toBe("1 · 94501");
    expect(listPreview([])).toBe("");
    const [estuary, point] = toForm(TERRITORY).zones;
    expect(zoneSummary(estuary)).toEqual({
      name: "Oakland–Alameda estuary",
      zips: "4 · 94607, 94606, 94612 …",
      neighborhoods: "1 · Jack London Square",
      polygon: "Yes · 3 points",
    });
    expect(zoneSummary(point).polygon).toBe("No");
    expect(zoneSummary({ ...point, polygon: "[[1,2]" }).polygon).toBe("Needs a fix");
  });
});

describe("territory panel markup", () => {
  const html = load()("TerritoryPanel", { settings: TERRITORY_SETTINGS });
  const t = text(html);

  it("summarizes the territory and all four zones first", () => {
    expect(t).toContain("East Bay waterfront, CA");
    expect(t).toContain("4 zones · Search places: Oakland, CA; Alameda, CA; Emeryville, CA; Berkeley, CA");
    for (const z of TERRITORY.zones) expect(html).toContain(`data-zone="${z.id}"`);
    expect(t).toContain("Oakland–Alameda estuary 4 · 94607, 94606, 94612 … 1 · Jack London Square Yes · 3 points");
    expect(t).toContain("Emeryville and West Oakland 1 · 94608 None No");
    // The summary table comes before any editable field.
    expect(html.indexOf("Territory zones")).toBeLessThan(html.indexOf("<input"));
  });

  it("opens each zone's editor on demand with a named, state-announcing Edit button", () => {
    const buttons = [...html.matchAll(/<button type="button" class="btn btn-sm" aria-expanded="(true|false)" aria-controls="([^"]+)">Edit<span class="sr-only"> ([^<]+)<\/span><\/button>/g)];
    expect(buttons.map((b) => b[3])).toEqual(TERRITORY.zones.map((z) => z.name));
    expect(buttons.every((b) => b[1] === "false")).toBe(true);
    for (const b of buttons) expect(html).toMatch(new RegExp(`<div id="${b[2]}" hidden="" data-zone-editor="">`));
  });

  it("keeps territory details and polygon coordinates behind closed disclosures", () => {
    expect(html).toMatch(/<details class="disclosure" data-territory-details=""><summary>Edit territory details<\/summary>/);
    const advanced = [...html.matchAll(/<details class="disclosure [^"]*"( open="")? data-advanced="polygon"><summary>Advanced: polygon coordinates/g)];
    expect(advanced).toHaveLength(4);
    expect(advanced.every((m) => !m[1])).toBe(true);
    // The polygon textarea lives inside the advanced disclosure.
    const firstAdvanced = html.indexOf('data-advanced="polygon"');
    expect(html.indexOf("Polygon · [lat, lng] pairs")).toBeGreaterThan(firstAdvanced);
  });

  it("keeps Save territory in place but disabled until something changes, with the reason beside it", () => {
    expect(html).toMatch(/<button type="submit" class="btn btn-primary" disabled="">.*Save territory<\/button>/s);
    expect(t).toContain("No unsaved changes");
    expect(t).toContain("Add zone");
  });
});

describe("settings screen order", () => {
  it("shows Providers, then Territory with its zone summary, then the admin CRM import", () => {
    const html = tsxRenderer("src/components/settings/SettingsScreen.tsx")("SettingsScreen", {});
    const at = (s: string) => html.indexOf(s);
    expect(at('id="providers"')).toBeGreaterThan(-1);
    expect(at('id="providers"')).toBeLessThan(at('id="territory"'));
    expect(at('id="territory"')).toBeLessThan(at('id="crm-import"'));
    expect(text(html)).toContain("Admin: upload a CRM export");
  });
});
