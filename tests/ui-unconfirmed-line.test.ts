/**
 * Pilot review fixes, round 3 (finding 7 siblings): one uncertainty pattern on every screen (decision 10, V10).
 *
 * Unconfirmed items read as ONE amber line, "Not confirmed: A · B" (NOT_CONFIRMED), in a group named
 * UNCONFIRMED_GROUP: each item once, its stored "?" and surrounding spaces dropped. Supported tags stay plain tags.
 * The same input gives the same line and the same group on the facility page, a research match row and Calls (a
 * match's steps), and on the brief and the facility page (inferred tags). The acceptance capture finds the group by
 * that name. No browser: server renders (react-dom/server), pure helpers and source checks; fixtures only.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BriefView, FacilityDetail } from "@/lib/api-types";
import type { BriefContent } from "@/lib/types";
import { NOT_CONFIRMED, UNCONFIRMED_GROUP } from "@/lib/client/vocabulary";
import { notConfirmedText, splitFacilityTags, unconfirmedSteps } from "@/components/facility/facilityModel";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW, facilityDetail, matchReason, referenceBrief } from "./ui-brief-render-fixtures";
import { result } from "./ui-research-matches-fixtures";
import { queueItem } from "./ui-fixtures";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** Stored values as research left them: a "?" mark, stray spaces, a repeat in another case, a bare "?". */
const STEPS = ["Bagging?", "  Case packing ?  ", "bagging", "Manual case packing ?", "?"];
const STEPS_LINE = "Not confirmed: Bagging · Case packing · Manual case packing";

const TAGS: FacilityDetail["tags"] = [
  { kind: "product", value: "bread", status: "published" },
  { kind: "work_step", value: "Bagging", status: "hypothesis" },
  { kind: "work_step", value: "Manual case packing ?", status: "hypothesis" },
  { kind: "work_step", value: "bagging", status: "hypothesis" },
  { kind: "product", value: "Snack bars", status: "hypothesis" },
];
const TAGS_LINE = "Not confirmed: Bagging (work step) · Manual case packing (work step) · Snack bars (product)";

/** Every "Not confirmed" group on a page: its element, attributes after the class, and the amber line's text. */
function groups(html: string, field: "unconfirmed" | "unconfirmed-tags") {
  const re = new RegExp(
    `<(p|span|div)(?: class="[^"]*")?( role="group" aria-label="[^"]*" data-field="${field}")><span class="uncertain"><svg[\\s\\S]*?</svg><span>([^<]*)</span></span></\\1>`,
    "g",
  );
  return [...html.matchAll(re)].map((m) => ({ tag: m[1], attrs: m[2], text: m[3].replace(/&#x27;/g, "'").replace(/&amp;/g, "&") }));
}

const renderFacility = (detail: FacilityDetail) =>
  tsxRenderer("src/components/facility/FacilityDetail.tsx")("FacilityBody", { detail, from: null, onReload: () => {}, onReplace: () => {}, now: NOW });

const renderRow = (unconfirmed: string[]) =>
  tsxRenderer("src/components/research/MatchRows.tsx")("ResultRow", {
    r: result({ unconfirmed }),
    selected: false,
    isLast: false,
    onToggle: () => {},
    onRemember: () => {},
    dateFallback: null,
  });

const renderCallsSources = (detail: FacilityDetail) =>
  tsxRenderer("src/components/calls/FacilityBriefPanel.tsx")("Sources", { item: queueItem(), detail, loading: false, error: null, onRetry: () => {} });

const renderBrief = (tags: BriefContent["worthDiscussing"]["tags"]) => {
  const base = referenceBrief();
  const brief: BriefView = referenceBrief({}, { worthDiscussing: { ...base.content.worthDiscussing, tags } });
  return tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", {
    brief,
    facility: null,
    searchConfigured: true,
    setupLine: null,
    picking: null,
    onPick: () => {},
    retrying: false,
    onRetryRun: () => {},
    onAdded: () => {},
    actionError: null,
    now: NOW,
  });
};

describe("the shared text: one line, each item once, no '?'", () => {
  it("notConfirmedText labels the items with NOT_CONFIRMED, joined with ' · '", () => {
    expect(notConfirmedText(STEPS)).toBe(STEPS_LINE);
    expect(notConfirmedText(STEPS)?.startsWith(`${NOT_CONFIRMED}: `)).toBe(true);
    expect(unconfirmedSteps(STEPS)).toEqual(["Bagging", "Case packing", "Manual case packing"]);
    expect(notConfirmedText([])).toBeNull();
    expect(notConfirmedText(["?", "  "])).toBeNull();
  });

  it("inferred tags keep their kind; the same text whatever screen asks", () => {
    expect(notConfirmedText(splitFacilityTags(TAGS).unconfirmed)).toBe(TAGS_LINE);
  });
});

describe("a match's unconfirmed steps: the facility page, a match row and Calls show the same group and line", () => {
  const detail = facilityDetail({ tags: [], matchReasons: [matchReason("ss_snack", { unconfirmed: STEPS })] });
  const screens = {
    facility: groups(renderFacility(detail), "unconfirmed"),
    matchRow: groups(renderRow(STEPS), "unconfirmed"),
    calls: groups(renderCallsSources(detail), "unconfirmed"),
  };

  it("each screen has exactly one group, named UNCONFIRMED_GROUP, holding the same amber line", () => {
    for (const [screen, found] of Object.entries(screens)) {
      expect(found.map((g) => g.text), screen).toEqual([STEPS_LINE]);
      expect(found[0].attrs, screen).toBe(` role="group" aria-label="${UNCONFIRMED_GROUP}" data-field="unconfirmed"`);
    }
    expect(UNCONFIRMED_GROUP).toBe("Unconfirmed");
  });

  it("no screen keeps an older wording: no 'Unconfirmed:' label, no '?' after an item, no per-item chips", () => {
    const pages = [renderFacility(detail), renderRow(STEPS), renderCallsSources(detail)];
    for (const html of pages) {
      expect(html).not.toContain("Unconfirmed:");
      expect(html).not.toMatch(/Bagging\s*\?|Case packing\s*\?/);
      expect(html).not.toContain(`aria-label="${NOT_CONFIRMED}"`);
    }
  });

  it("nothing unconfirmed: no empty group on any screen", () => {
    const none = facilityDetail({ tags: [], matchReasons: [matchReason("ss_snack", { unconfirmed: ["?"] })] });
    for (const html of [renderFacility(none), renderRow([]), renderCallsSources(none)]) expect(html).not.toContain(`aria-label="${UNCONFIRMED_GROUP}"`);
  });
});

describe("inferred tags: the brief shows them as the facility page does", () => {
  const brief = renderBrief(TAGS);
  const facility = renderFacility(facilityDetail({ tags: TAGS, matchReasons: [] }));

  it("both screens show one 'Unconfirmed' group with the same amber line", () => {
    for (const [screen, html] of Object.entries({ brief, facility })) {
      const found = groups(html, "unconfirmed-tags");
      expect(found.map((g) => g.text), screen).toEqual([TAGS_LINE]);
      expect(found[0].attrs, screen).toBe(` role="group" aria-label="${UNCONFIRMED_GROUP}" data-field="unconfirmed-tags"`);
    }
  });

  it("the brief keeps supported tags as plain tags: no dashed modifier, no grey '?' after a tag", () => {
    const list = /<ul [^>]*aria-label="Product, pack format and work step tags">([\s\S]*?)<\/ul>/.exec(brief)?.[1] ?? "";
    const items = [...list.matchAll(/<li class="([^"]+)">/g)].map((m) => m[1].trim().split(/\s+/).length);
    expect(items).toEqual([1]);
    expect(list.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).toBe("product bread");
    const work = brief.slice(brief.indexOf('aria-labelledby="sec-discuss"'), brief.indexOf('<summary id="sec-formic"'));
    expect(work).not.toContain('<span aria-hidden="true">?</span>');
    expect(read("src/components/research/brief.module.css")).not.toMatch(/\.tagUnconfirmed\b/);
  });

  it("a brief whose tags are all inferred shows the line alone (no empty tag list)", () => {
    const html = renderBrief([{ kind: "work_step", value: "case packing ?", status: "hypothesis" }]);
    expect(html).not.toContain('aria-label="Product, pack format and work step tags"');
    expect(groups(html, "unconfirmed-tags").map((g) => g.text)).toEqual(["Not confirmed: case packing (work step)"]);
  });
});

describe("one source of the markup, and the capture finds it", () => {
  it("only NotConfirmedLine names the group; no screen spells the line itself", () => {
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx$/.test(e.name)) {
          const src = fs.readFileSync(p, "utf8");
          if (/aria-label=(?:"Unconfirmed"|"Not confirmed"|\{NOT_CONFIRMED\}|\{UNCONFIRMED_GROUP\})|\{NOT_CONFIRMED\}:|>Unconfirmed:/.test(src)) hits.push(path.relative(ROOT, p).replace(/\\/g, "/"));
        }
      }
    };
    walk(path.join(ROOT, "src/components"));
    expect(hits).toEqual(["src/components/facility/NotConfirmedLine.tsx"]);
  });

  it("pilot-capture reads rows and the facility page through the same 'Unconfirmed' group selector", () => {
    const capture = read("scripts/acceptance/pilot-capture.mjs");
    expect(capture).toContain(`pc.UNCONFIRMED_GROUP = '[role="group"][aria-label="${UNCONFIRMED_GROUP}"]';`);
    expect(capture).toContain("info.unconfirmed = pc.unconfirmed(row);");
    expect(capture).toContain("out.unconfirmedChips = pc.unconfirmed(main);");
    expect(capture).toContain(`.replace(/^${NOT_CONFIRMED}:\\s*/, "")`);
    expect(capture).not.toMatch(/aria-label="(?:Unconfirmed|Not confirmed)"\] > \*/);
  });
});
