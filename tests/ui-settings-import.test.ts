import { describe, expect, it } from "vitest";
import type { ImportPreview } from "@/lib/api-types";
import {
  buildResolutions,
  cellText,
  countByStatus,
  defaultChoices,
  isAcceptedImportFile,
  isCsvName,
  setAll,
  unresolvedRows,
} from "@/components/settings/importResolutions";

type Match = ImportPreview["matches"][number];

const matches: Match[] = [
  {
    importRowId: "row_matched",
    tab: "customer_sites",
    rowNumber: 2,
    label: "Land O’Frost — Lansing",
    status: "matched",
    candidates: [{ facilityId: "fac_lof", orgId: "org_lof", label: "Land O’Frost — Lansing, IL", score: 0.97 }],
  },
  {
    importRowId: "row_ambiguous",
    tab: "call_list",
    rowNumber: 3,
    label: "Peerless Coffee",
    status: "ambiguous",
    candidates: [
      { facilityId: "fac_a", orgId: "org_p", label: "Peerless — Oakland plant", score: 0.8 },
      { facilityId: null, orgId: "org_p", label: "Peerless Coffee & Tea (company)", score: 0.7 },
    ],
  },
  { importRowId: "row_unmatched", tab: "call_list", rowNumber: 4, label: "Acme Kitting", status: "unmatched", candidates: [] },
];

describe("defaultChoices", () => {
  it("links matched rows, leaves ambiguous rows for the rep, creates unmatched rows", () => {
    expect(defaultChoices(matches)).toEqual({
      row_matched: { action: "link", candidate: 0 },
      row_ambiguous: null,
      row_unmatched: { action: "new" },
    });
  });

  it("a matched row without candidates falls back to create", () => {
    expect(defaultChoices([{ ...matches[0], candidates: [] }])).toEqual({ row_matched: { action: "new" } });
  });
});

describe("buildResolutions", () => {
  it("blocks commit until every ambiguous row is resolved", () => {
    const choices = defaultChoices(matches);
    const { unresolved, resolutions } = buildResolutions(matches, choices);
    expect(unresolved).toEqual(["row_ambiguous"]);
    expect(unresolvedRows(matches, choices).map((m) => m.importRowId)).toEqual(["row_ambiguous"]);
    expect(resolutions.row_matched).toEqual({ action: "link", facilityId: "fac_lof", orgId: "org_lof" });
    expect(resolutions.row_unmatched).toEqual({ action: "new" });
    expect(resolutions.row_ambiguous).toBeUndefined();
  });

  it("maps a chosen candidate to its facility / org ids (null facility kept as null)", () => {
    const choices = { ...defaultChoices(matches), row_ambiguous: { action: "link" as const, candidate: 1 } };
    const { unresolved, resolutions } = buildResolutions(matches, choices);
    expect(unresolved).toEqual([]);
    expect(resolutions.row_ambiguous).toEqual({ action: "link", facilityId: null, orgId: "org_p" });
  });

  it("supports skip and create-new for any row", () => {
    const choices = { row_matched: { action: "skip" as const }, row_ambiguous: { action: "new" as const }, row_unmatched: { action: "skip" as const } };
    expect(buildResolutions(matches, choices).resolutions).toEqual({
      row_matched: { action: "skip" },
      row_ambiguous: { action: "new" },
      row_unmatched: { action: "skip" },
    });
  });

  it("treats an out-of-range candidate as unresolved", () => {
    const choices = { ...defaultChoices(matches), row_ambiguous: { action: "link" as const, candidate: 5 } };
    expect(buildResolutions(matches, choices).unresolved).toEqual(["row_ambiguous"]);
  });
});

describe("helpers", () => {
  it("setAll changes only rows with that status", () => {
    const next = setAll(matches, defaultChoices(matches), "unmatched", { action: "skip" });
    expect(next.row_unmatched).toEqual({ action: "skip" });
    expect(next.row_matched).toEqual({ action: "link", candidate: 0 });
  });

  it("counts statuses", () => {
    expect(countByStatus(matches)).toEqual({ matched: 1, ambiguous: 1, unmatched: 1 });
  });

  it("accepts only .xlsx and .csv", () => {
    expect(isAcceptedImportFile("Formic_SDR_Account_Map.xlsx")).toBe(true);
    expect(isAcceptedImportFile("calls.CSV")).toBe(true);
    expect(isAcceptedImportFile("notes.pdf")).toBe(false);
    expect(isCsvName("calls.csv ")).toBe(true);
    expect(isCsvName("book.xlsx")).toBe(false);
  });

  it("renders sample cells as plain text", () => {
    expect(cellText(null)).toBe("");
    expect(cellText(42)).toBe("42");
    expect(cellText({ a: 1 })).toBe('{"a":1}');
    expect(cellText("=HYPERLINK(\"x\")")).toBe("=HYPERLINK(\"x\")");
  });
});
