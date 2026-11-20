/**
 * Workflow tab: the step copy must stay verbatim with DESIGN.md ("Workflow tab · ready-to-use copy"), each step
 * links to its screen, previews are labeled inert illustrations, and sample values stay fictional.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { WORKFLOW_STEPS, instructionMarkdown, instructionText, stepAnchor } from "@/components/workflow/steps";
import { SAMPLE, SAMPLE_OPENER } from "@/components/workflow/samples";
import { parsePhone } from "@/lib/util/phone";
import { tsxRenderer } from "./workflow-render-tsx";

const ROOT = path.resolve(__dirname, "..");

/** Rows of the DESIGN.md "Workflow tab · ready-to-use copy" table as { title, instruction } (markdown). */
function designRows(): { title: string; instruction: string }[] {
  const md = fs.readFileSync(path.join(ROOT, "DESIGN.md"), "utf8");
  const start = md.indexOf("## Workflow tab · ready-to-use copy");
  expect(start).toBeGreaterThan(-1);
  const rest = md.slice(start).split("\n").slice(1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  const section = end === -1 ? rest : rest.slice(0, end);
  return section
    .filter((l) => l.startsWith("|") && !/^\|\s*-/.test(l) && !/^\|\s*Step\s*\|/.test(l))
    .map((l) => {
      const cells = l.split("|").slice(1, -1).map((c) => c.trim());
      return { title: cells[0].replace(/^\*\*(.*)\*\*$/, "$1"), instruction: cells[1] };
    });
}

function render(): string {
  return tsxRenderer("src/components/workflow/WorkflowSteps.tsx")("WorkflowSteps");
}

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

describe("Workflow copy", () => {
  it("matches DESIGN.md verbatim: six steps, titles and instructions with bold control names", () => {
    const rows = designRows();
    expect(rows).toHaveLength(6);
    expect(WORKFLOW_STEPS).toHaveLength(6);
    WORKFLOW_STEPS.forEach((step, i) => {
      expect(step.n).toBe(i + 1);
      expect(step.title).toBe(rows[i].title);
      expect(instructionMarkdown(step.instruction)).toBe(rows[i].instruction);
    });
  });

  it("names the controls Nick will see in bold", () => {
    const bold = WORKFLOW_STEPS.flatMap((s) => s.instruction.filter((p) => typeof p !== "string").map((p) => (p as { b: string }).b));
    expect(bold).toEqual([
      "Research",
      "Run first research batch",
      "East Bay matches",
      // Rows no longer open on a click: the source sits behind Details (docs/audit spec §2, wave 1).
      "Details",
      "Add to campaign",
      "Call",
      "Log outcome",
      "Referral",
      "Add callback",
      "Save & next",
      "Calls",
    ]);
  });

  it("plain-text helper drops markup only", () => {
    expect(instructionText(WORKFLOW_STEPS[4].instruction)).toBe(
      "Choose Log outcome. If someone gives you a name and a time to call back, select Referral and Add callback, enter both, then choose Save & next.",
    );
  });

  it("links every step to its screen", () => {
    expect(WORKFLOW_STEPS.map((s) => s.links.map((l) => l.href))).toEqual([
      ["/research"],
      ["/research"],
      ["/research", "/campaigns"],
      ["/calls"],
      ["/calls"],
      ["/calls", "/handoffs"],
    ]);
    for (const s of WORKFLOW_STEPS) for (const l of s.links) expect(l.label).toMatch(/^Open [A-Z][a-z]+$/);
  });
});

describe("Workflow samples are fictional", () => {
  it("uses a 555-01xx number that parses as a display phone", () => {
    expect(SAMPLE.phone).toMatch(/^\(\d{3}\) 555-01\d{2}$/);
    expect(parsePhone(SAMPLE.phone)?.display).toBe(SAMPLE.phone);
  });

  it("uses example companies, a placeholder person and generic roles", () => {
    for (const name of [SAMPLE.referenceCompany, SAMPLE.matchCompany, SAMPLE.bakeryCompany, SAMPLE.roasteryCompany]) {
      expect(name).toMatch(/^Example /);
    }
    expect(SAMPLE.referredName).toBe("Jane Doe");
    expect(SAMPLE.sourceDomain).toBe("example.com");
    expect(SAMPLE.sharedWorkflow).toBe("Recurring variety-pack assembly");
    expect(SAMPLE.callbackReason).toBe("Callback · 10:00 AM PT");
  });

  it("takes the opener from the product talk track", () => {
    expect(SAMPLE_OPENER).toBe("Hi, this is Nick with Formic. Who oversees packaging at the Alameda plant?");
  });
});

describe("Workflow markup", () => {
  const html = render();

  it("renders six steps with verbatim titles, anchors and Open links", () => {
    const items = html.match(/<li class="[^"]*" id="step-\d"/g) ?? [];
    expect(items).toHaveLength(6);
    for (const s of WORKFLOW_STEPS) {
      const id = stepAnchor(s.n);
      const h2 = new RegExp(`<h2[^>]*id="${id}-title"[^>]*>(.*?)</h2>`).exec(html);
      expect(h2).not.toBeNull();
      expect(h2![1].replace(/<[^>]+>/g, "")).toBe(s.title);
      for (const l of s.links) {
        expect(html).toContain(`href="${l.href}"`);
      }
    }
    const links = html.match(/<a [^>]*class="btn btn-sm"[^>]*>/g) ?? [];
    expect(links).toHaveLength(WORKFLOW_STEPS.reduce((n, s) => n + s.links.length, 0));
    for (const a of links) expect(a).toMatch(/aria-describedby="step-\d-title"/);
  });

  it("renders bold control names as <strong>", () => {
    expect(html).toContain("<strong>Run first research batch</strong>");
    expect(html).toContain("<strong>Save &amp; next</strong>");
  });

  it("marks each preview as a labeled image whose controls are inert and unfocusable", () => {
    const starts = [...html.matchAll(/<div class="[^"]*" role="img" aria-label="([^"]+)"/g)];
    expect(starts).toHaveLength(6);
    starts.forEach((m, i) => {
      expect(m[1]).toBe(WORKFLOW_STEPS[i].previewLabel.replace(/&/g, "&amp;"));
      const frame = elementAt(html, m.index!);
      expect(frame).toMatch(/<div class="[^"]*" inert="">/);
      expect(frame).not.toMatch(/<a\b/);
      for (const b of frame.match(/<button\b[^>]*>/g) ?? []) expect(b).toContain('tabindex="-1"');
      for (const inp of frame.match(/<input\b[^>]*>/g) ?? []) expect(inp).toContain('tabindex="-1"');
      expect(frame).toContain("Example");
    });
  });

  it("shows the specific controls each step names", () => {
    const frames = [...html.matchAll(/role="img"/g)].map((m) => elementAt(html, html.lastIndexOf("<div", m.index!)));
    expect(frames[0]).toContain("Run first research batch");
    expect(frames[0]).toContain("Reference companies");
    expect(frames[0]).toMatch(/Reference company[\s\S]*Company brief[\s\S]*East Bay matches/);
    // A finished cell reads as its action (batchRows actionLabel), as on the shipping Research tab.
    expect(frames[0]).toContain("Open brief");
    expect(frames[0]).toContain("View 2 matches");
    expect(frames[0]).toContain("2 eligible");
    expect(frames[1]).toContain("East Bay matches");
    expect(frames[1]).toMatch(/<strong[^>]*>Recurring variety-pack assembly<\/strong>/);
    expect(frames[1]).toContain("Ask for: <strong>Fulfillment lead</strong>");
    // Row order as shipped: facility → why it fits (with its kind) → route, then Details with the source.
    expect(frames[1]).toMatch(/Example Kitting Co\.[\s\S]*Recurring variety-pack assembly[\s\S]*Workflow comparison[\s\S]*Facility switchboard[\s\S]*Ask for:[\s\S]*Details[\s\S]*example\.com/);
    expect(frames[2].match(/<input[^>]*checked=""/g)).toHaveLength(2);
    expect(frames[2]).toContain("Add to campaign");
    expect(frames[2]).toContain("Review selection");
    expect(frames[2]).toContain("Open call queue");
    expect(frames[3]).toContain("(510) 555-0100");
    expect(frames[3]).toContain("Facility switchboard");
    expect(frames[3]).toMatch(/btn btn-primary[^"]*"[^>]*>[\s\S]*?Call<\/span>/);
    expect(frames[3]).toContain("Copy number");
    expect(frames[4]).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Referral<\/button>/);
    expect(frames[4]).toContain("Add callback");
    // The shipping field labels (OutcomeForm): Ask for (name), Role/title, Date, Time, Time zone.
    expect(frames[4]).toMatch(/Ask for \(name\)[\s\S]*Role\/title/);
    expect(frames[4]).toMatch(/Date[\s\S]*Time[\s\S]*Time zone/);
    expect(frames[4]).toContain("Save &amp; next");
    expect(frames[5]).toContain("Callback · 10:00 AM PT");
    expect(frames[5]).toContain("Referred by Receptionist");
    expect(frames[5]).toContain("Callback due");
    expect(frames[5]).toContain("Handoff");
  });
});
