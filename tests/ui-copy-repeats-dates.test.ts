/**
 * Dates and shared labels on source / route / provenance chips: an old record always carries its year (a 2022 city
 * record must not read "Sep 20"), route basis reads the same everywhere, and the shared badges use the vocabulary.
 */
import { describe, expect, it } from "vitest";
import { basisLine, fmtSourceDate, routeBasisOf } from "../src/lib/client/format";
import { tsxRenderer } from "./workflow-render-tsx";

const NOW = new Date("2026-11-19T17:00:00Z");

describe("fmtSourceDate", () => {
  it("always carries the year, in any calendar year (no clock dependence)", () => {
    expect(fmtSourceDate("2026-11-18", NOW)).toBe("Nov 18, 2026");
    // The same text a year later and without a clock: nothing depends on the current year.
    expect(fmtSourceDate("2026-11-18", new Date("2027-03-01T12:00:00Z"))).toBe("Nov 18, 2026");
    expect(fmtSourceDate("2026-11-18")).toBe("Nov 18, 2026");
    expect(fmtSourceDate("2022-09-20", NOW)).toBe("Sep 20, 2022");
    expect(fmtSourceDate("2025-12-30T18:00:00Z", NOW)).toBe("Dec 30, 2025");
    expect(fmtSourceDate(null, NOW)).toBe("Date unknown");
    expect(fmtSourceDate("not a date", NOW)).toBe("not a date");
  });
});

describe("route basis", () => {
  it("maps provenance to the origin of a route", () => {
    expect(routeBasisOf("live")).toBe("published");
    expect(routeBasisOf("saved")).toBe("published");
    expect(routeBasisOf("fixture")).toBe("published");
    expect(routeBasisOf("manual")).toBe("rep_confirmed");
    expect(routeBasisOf("call")).toBe("call_confirmed");
    expect(routeBasisOf("import")).toBe("import");
    expect(routeBasisOf("apollo")).toBe("apollo");
  });

  it("says when the basis has no date instead of a bare question mark", () => {
    expect(basisLine("Published", "2026-11-11", NOW)).toBe("Published Nov 11, 2026");
    expect(basisLine("Published", "2026-11-11", new Date("2027-01-02T12:00:00Z"))).toBe("Published Nov 11, 2026");
    expect(basisLine("Published", "2022-09-20", NOW)).toBe("Published Sep 20, 2022");
    expect(basisLine("Rep-confirmed", null, NOW)).toBe("Rep-confirmed · date unknown");
  });
});

describe("shared badges use the vocabulary", () => {
  const ui = () => tsxRenderer("src/components/ui/index.tsx");
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  it("provenance reads Live research / Saved public record / Fixture (test data), with the year on old dates", () => {
    expect(text(ui()("ProvenanceBadge", { provenance: "live" }))).toBe("Live research");
    expect(text(ui()("ProvenanceBadge", { provenance: "saved", demo: true }))).toBe("Saved public record");
    expect(text(ui()("ProvenanceBadge", { provenance: "fixture" }))).toBe("Fixture (test data)");
    expect(text(ui()("ProvenanceBadge", { provenance: "manual" }))).toBe("Entered by rep");
    expect(text(ui()("ProvenanceBadge", { provenance: "saved", date: "2022-09-20" }))).toBe("Saved public record · Sep 20, 2022");
    expect(text(ui()("ProvenanceBadge", { provenance: "saved", date: "2026-11-18" }))).toBe("Saved public record · Nov 18, 2026");
  });

  it("an unconfirmed claim reads Unverified (words, plus an icon)", () => {
    const html = ui()("EvidenceBadge", { status: "hypothesis" });
    expect(text(html)).toBe("Unverified");
    expect(html).toContain("<svg");
    expect(text(ui()("EvidenceBadge", { status: "published" }))).toBe("Published");
    expect(text(ui()("EvidenceBadge", { status: "call_confirmed" }))).toBe("Confirmed on call");
  });

  it("a source link shows an old publication year, with the kind of each date", () => {
    const html = ui()("SourceLink", { source: { url: "https://example.org/permit", title: "City permit", domain: "example.org", publishedAt: "2022-09-20", retrievedAt: "2026-11-18" } });
    expect(text(html)).toContain("City permit (opens in new tab) · Documented in 2022 · Retrieved Nov 18, 2026");
    // A phone number's page keeps its own date at any age (field "phone" is not a historical field).
    const recent = ui()("SourceLink", { source: { url: "https://example.org/news", title: "News", domain: "example.org", publishedAt: "2026-09-20", retrievedAt: "2026-11-18" }, field: "phone" });
    expect(text(recent)).toContain("News (opens in new tab) · Dated Sep 20, 2026 · Retrieved Nov 18, 2026");
  });

  it("StatusNote announces its message and keeps actions outside the live region", () => {
    const html = ui()("StatusNote", { children: "Added 2 to X", actions: "LINK", onDismiss: () => {} });
    expect(html).toMatch(/<div role="status" aria-live="polite" class="status-note-text">Added 2 to X<\/div><div class="status-note-actions">LINK<button/);
  });
});
