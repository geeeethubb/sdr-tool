/**
 * The Workflow tab rendered to static HTML (src/components/workflow/WorkflowPage.tsx): h1 → "Quick start" (six
 * steps, step 1 adapted to the workspace) → "SDR operating guide" (contents + eight closed <details> chapters whose
 * <summary> holds the chapter heading, each with When to use it, Steps, What success looks like and a self link;
 * chapter 8 with its admin subsection). The "Back to …" link renders only for a validated from. Also checks the three
 * contextual help links (brief, matches, calls) carry the rep's place. TEST DATA only.
 */
import { describe, expect, it } from "vitest";
import type { QueueItem } from "@/lib/api-types";
import { EMPTY_FILTERS } from "@/components/research/searchFilters";
import { GUIDE_CHAPTERS, chapterSteps, guideText } from "@/components/workflow/guide";
import { FRESH_STATE, type ResearchState } from "@/components/workflow/researchState";
import { WORKFLOW_STEPS } from "@/components/workflow/steps";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW, search } from "./ui-research-matches-fixtures";
import { queueItem } from "./ui-fixtures";

const renderPage = (props: Record<string, unknown>) => tsxRenderer("src/components/workflow/WorkflowPage.tsx")("WorkflowPage", props);

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** Contents of the element that opens at `startIdx` (balanced on the same tag name). */
function elementAt(html: string, startIdx: number): string {
  const tag = /^<([a-z0-9]+)/i.exec(html.slice(startIdx))![1];
  const re = new RegExp(`<${tag}\\b|</${tag}>`, "gi");
  re.lastIndex = startIdx;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(startIdx, m.index + m[0].length);
  }
  throw new Error("unbalanced " + tag);
}

function byId(html: string, id: string): string {
  const i = html.search(new RegExp(`<[a-z0-9]+ [^>]*id="${id}"`));
  expect(i, `#${id}`).toBeGreaterThan(-1);
  return elementAt(html, i);
}

const READY: ResearchState = {
  phase: "ready",
  progress: { done: 6, total: 6 },
  example: {
    company: "Mary’s Gone Crackers",
    brief: { label: "Open brief", href: "/research/briefs/brief_1" },
    matches: { label: "View 3 eligible", href: "/research/searches/ss_1" },
    briefState: "Ready",
    matchesState: "Ready",
  },
  primary: null,
  setupNeeded: false,
};

describe("Workflow page structure", () => {
  const html = renderPage({ research: FRESH_STATE, back: null });

  it("reads h1 Workflow → h2 Quick start (six h3 steps) → h2 SDR operating guide (eight h3 chapters)", () => {
    const headings = [...html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => `${m[1]}:${text(m[2])}`);
    expect(headings[0]).toBe("1:Workflow");
    expect(headings[1]).toBe("2:Quick start");
    expect(headings.slice(2, 8)).toEqual(WORKFLOW_STEPS.map((s) => `3:${s.title}`));
    expect(headings[8]).toBe("2:SDR operating guide");
    expect(headings.slice(9)).toEqual(GUIDE_CHAPTERS.map((c) => `3:${c.n}. ${c.title}`));
  });

  it("keeps the six illustrations inside the Quick start (labeled images) and none in the guide", () => {
    const quick = byId(html, "quick-start");
    expect(quick.match(/role="img"/g)).toHaveLength(6);
    expect(byId(html, "operating-guide")).not.toMatch(/role="img"/);
  });

  it("renders the eight chapters as closed disclosures with stable ids, in order, the heading inside the summary", () => {
    const ids = [...html.matchAll(/<details id="([^"]+)"[^>]*data-chapter=/g)].map((m) => m[1]);
    expect(ids).toEqual(GUIDE_CHAPTERS.map((c) => c.id));
    for (const ch of GUIDE_CHAPTERS) {
      const d = byId(html, ch.id);
      expect(d).not.toMatch(/^<details[^>]*\bopen\b/);
      const summary = elementAt(d, d.indexOf("<summary"));
      expect(summary).toMatch(new RegExp(`<h3 id="${ch.id}-title"`));
      expect(text(summary)).toBe(`${ch.n}. ${ch.title}`);
      const body = text(d.slice(d.indexOf("</summary>")));
      expect(body).toMatch(/When to use it[\s\S]*Steps[\s\S]*What success looks like/);
      expect(d).toContain(`href="#${ch.id}"`); // Link to this chapter
      expect(d.match(/<ol\b/g)?.length ?? 0, ch.id).toBeGreaterThanOrEqual(1);
    }
  });

  it("lists the chapters in a contents nav of plain links (not the Quick start's buttons)", () => {
    const nav = elementAt(html, html.indexOf('<nav aria-label="Guide chapters"'));
    const links = [...nav.matchAll(/<a href="#([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2].replace(/&amp;/g, "&")]);
    expect(links).toEqual(GUIDE_CHAPTERS.map((c) => [c.id, c.title]));
    expect(nav).not.toContain("btn");
  });

  it("prints every control the shown steps name in bold", () => {
    for (const ch of GUIDE_CHAPTERS) {
      const d = byId(html, ch.id);
      const shown = chapterSteps(ch, true).flatMap((s) => s.parts).filter((p) => typeof p === "object" && "control" in p).length;
      const stepsHtml = elementAt(d, d.indexOf("<ol"));
      expect(stepsHtml.match(/<strong class="[^"]*" data-control-page=/g)?.length ?? 0, ch.id).toBe(shown);
    }
  });

  it("chapter 8 carries its admin subsection with its own anchor", () => {
    const admin = byId(byId(html, "metrics-and-setup"), "admin-setup");
    expect(text(admin)).toMatch(/^Admin: provider status, territory and CRM import When to use it/);
    expect(admin).toMatch(/<h4 id="admin-setup-title" [^>]*tabindex="-1"/);
  });

  it("labels examples as saved public records or sample data", () => {
    expect(html).toContain("From the saved public records");
    expect(html).toContain("Sample data, not a real company or person");
  });
});

describe("step 1 adapts to the workspace", () => {
  it("fresh: Run the research / Run first research batch, and chapter 1 starts with it", () => {
    const html = renderPage({ research: FRESH_STATE, back: null });
    expect(text(byId(html, "step-1-title"))).toBe("1. Run the research");
    expect(byId(html, "step-1")).toContain("<strong>Run first research batch</strong>");
    const ch1 = byId(html, "run-research");
    const first = text(elementAt(ch1, ch1.indexOf("<li")));
    expect(first).toMatch(/^Open Research and choose Run first research batch/);
    expect(html).toContain('data-research-phase="fresh"');
  });

  it("completed batches: Reopen the research names View N eligible in one sentence, links straight to the matches, and chapter 1 follows", () => {
    const html = renderPage({ research: READY, back: null });
    expect(text(byId(html, "step-1-title"))).toBe("1. Reopen the research");
    const step = byId(html, "step-1");
    expect(text(elementAt(step, step.indexOf("<p"))).replace(/ ([,.])/g, "$1")).toBe("On Research, choose View 3 eligible beside Mary’s Gone Crackers.");
    expect(step).toContain("<strong>View 3 eligible</strong>");
    expect(step).not.toContain("Run first research batch</strong>");
    expect(step).toContain('href="/research/searches/ss_1"');
    // The illustration shows the reference row without the batch button, the matches cell ringed.
    const frame = elementAt(step, step.lastIndexOf("<div", step.indexOf('role="img"')));
    expect(frame).not.toContain("Run first research batch");
    expect(text(frame)).toMatch(/Reference company Company brief Matches/);
    expect(frame).toMatch(/class="illus-target[^"]*" data-step="1"[^>]*>[\s\S]*?View 3 eligible/);
    const ch1 = byId(html, "run-research");
    expect(text(elementAt(ch1, ch1.indexOf("<li")))).toMatch(/Run first research batch is gone/);
    expect(html).toContain('data-research-phase="ready"');
  });
});

describe("step 1 illustration follows Research's cell layout", () => {
  it("saved research without a live key: the brief cell leads with Setup needed (and Why); the saved brief is the small link beneath, not the cell's action", () => {
    const SAVED: ResearchState = {
      phase: "ready",
      progress: { done: 6, total: 6 },
      example: {
        company: "Mary’s Gone Crackers",
        brief: { label: "Saved brief · Nov 18, 2026", href: "/research/briefs/brief_1" },
        matches: { label: "2 saved matches", href: "/research/searches/ss_1" },
        briefState: "Setup needed",
        matchesState: "2 saved matches",
        briefPlace: "beneath",
        matchesPlace: "cell",
        savedResearch: true,
      },
      primary: null,
      setupNeeded: true,
    };
    const html = renderPage({ research: SAVED, back: null });
    const step = byId(html, "step-1");
    const frame = elementAt(step, step.lastIndexOf("<div", step.indexOf('role="img"')));
    const t = text(frame);
    expect(t).toMatch(/Setup needed Why Saved brief · Nov 18, 2026 2 saved matches/);
    // "Saved brief" is not drawn as the cell's link; "2 saved matches" (the cell itself) is, and it is the ringed one.
    const actions = [...frame.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)].filter((m) => /fakeLink/.test(m[1]) && !/keptLink/.test(m[1])).map((m) => m[2]);
    expect(actions).toEqual(["2 saved matches"]);
    expect(frame).toMatch(/class="illus-target[^"]*" data-step="1"[^>]*>[\s\S]*?2 saved matches/);
    expect(frame).toMatch(/<span class="[^"]*keptLink[^"]*">[\s\S]*?Saved brief · Nov 18, 2026<\/span>/);
    expect(step).toContain('aria-label="Example of one row of the Reference companies section, with the columns Reference company, Company brief and Matches; the brief cell reads Setup needed, with the link Saved brief · Nov 18, 2026 beneath it');
    expect(text(step)).toContain("Live research needs setup, so these are the saved versions until it runs.");
  });
});

describe("the way back", () => {
  it("a validated from renders one Back to … link to that exact place", () => {
    const html = renderPage({ research: FRESH_STATE, back: { href: "/calls?campaign=cmp_1&f=fac_2", label: "Back to Calls" } });
    const links = [...html.matchAll(/<a [^>]*data-guide-back="from"[^>]*>/g)];
    expect(links).toHaveLength(1);
    expect(links[0][0]).toContain('href="/calls?campaign=cmp_1&amp;f=fac_2"');
    expect(text(elementAt(html, links[0].index!))).toBe("Back to Calls");
  });

  it("no from: no Back link on the server (the browser may offer history back for a same-origin referrer)", () => {
    const html = renderPage({ research: FRESH_STATE, back: null });
    expect(html).not.toContain("data-guide-back");
  });
});

describe("contextual help links keep the rep's place", () => {
  it("Matches: How to evaluate matches → #evaluate-matches with this search as from", () => {
    const html = tsxRenderer("src/components/research/SavedSearchView.tsx")("MatchesBody", {
      data: search(),
      providers: null,
      filters: EMPTY_FILTERS,
      onFilters: () => {},
      selected: new Set(),
      onSelected: () => {},
      last: null,
      onRemember: () => {},
      now: NOW,
    });
    const m = /<a [^>]*href="(\/workflow[^"]*)"[^>]*>How to evaluate matches<\/a>/.exec(html);
    expect(m).not.toBeNull();
    expect(m![1]).toBe("/workflow?from=%2Fresearch%2Fsearches%2Fss_snack#evaluate-matches");
  });

  it("Calls: How to log a call → #call-and-log with the queue URL and the selected call as from", () => {
    const item: QueueItem = queueItem();
    const html = tsxRenderer("src/components/calls/FacilityBriefPanel.tsx")("FacilityBriefPanel", {
      item,
      blockId: "blk_1",
      campaignId: null,
      formOpen: false,
      formAutoFocus: false,
      busy: false,
      headingRef: { current: null },
      onOpenForm: () => {},
      onCloseForm: () => {},
      onSaved: () => {},
      onSkip: () => {},
      onUndoSkip: () => {},
      onNext: null,
      onBack: null,
      notify: () => {},
      helpFrom: `/calls?campaign=cmp_1&f=${item.facilityId}`,
    });
    const m = /<a [^>]*href="(\/workflow[^"]*)"[^>]*>[\s\S]*?How to log a call<\/a>/.exec(html);
    expect(m).not.toBeNull();
    expect(m![1].replace(/&amp;/g, "&")).toBe(`/workflow?from=${encodeURIComponent(`/calls?campaign=cmp_1&f=${item.facilityId}`)}#call-and-log`);
  });

  it("Calls without a place still links to the chapter", () => {
    const html = tsxRenderer("src/components/calls/FacilityBriefPanel.tsx")("FacilityBriefPanel", {
      item: queueItem(),
      blockId: null,
      campaignId: null,
      formOpen: false,
      formAutoFocus: false,
      busy: false,
      headingRef: { current: null },
      onOpenForm: () => {},
      onCloseForm: () => {},
      onSaved: () => {},
      onSkip: () => {},
      onUndoSkip: () => {},
      onNext: null,
      onBack: null,
      notify: () => {},
    });
    expect(html).toContain('href="/workflow#call-and-log"');
  });

  it("the guide's chapter 2 opens with what the brief link promises (How to read this brief)", () => {
    expect(guideText(GUIDE_CHAPTERS[1].whenToUse)).toMatch(/brief/);
  });
});
