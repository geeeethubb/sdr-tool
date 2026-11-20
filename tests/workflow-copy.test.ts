/**
 * Workflow tab: the step copy must stay verbatim with DESIGN.md ("Workflow tab · ready-to-use copy"), one short
 * instruction per step, each step links to its screen, previews are cropped, labeled, inert illustrations (dashed
 * frame, unfilled buttons, one ringed target), and sample values stay fictional and presuppose no packing step.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { WORKFLOW_STEPS, instructionMarkdown, instructionText, stepAnchor } from "@/components/workflow/steps";
import { SAMPLE, SAMPLE_OPENER, SAMPLE_QUESTION, SAMPLE_ROUTE_LINE, sampleOpener } from "@/components/workflow/samples";
import { receptionOpener } from "@/lib/callprep";
import { unsupportedPresuppositions } from "@/lib/questions";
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

function render(props?: Record<string, unknown>): string {
  return tsxRenderer("src/components/workflow/WorkflowSteps.tsx")("WorkflowSteps", props);
}

/** Visible text of some markup (tags dropped, entities decoded, spaces squeezed). */
const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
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

  it("names the controls the rep will see in bold, as the running UI names them", () => {
    const bold = WORKFLOW_STEPS.flatMap((s) => s.instruction.filter((p) => typeof p !== "string").map((p) => (p as { b: string }).b));
    expect(bold).toEqual([
      "Research",
      "Run first research batch",
      // The match row's disclosure (EVIDENCE_AND_DETAILS) holds the sources.
      "Evidence & details",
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
    expect(instructionText(WORKFLOW_STEPS[4].instruction)).toBe("Choose Log outcome; add Referral or Add callback if you agreed one, then Save & next.");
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

  it("builds the call lines with the product's own call-prep builders, naming the configured rep or a labeled example", () => {
    expect(SAMPLE_OPENER).toBe(receptionOpener(SAMPLE.exampleRep, "Alameda plant"));
    expect(SAMPLE_OPENER).toBe("Hi, this is Sam Example with Formic. I'm trying to reach whoever oversees packing at the Alameda plant. Are you the right person?");
    expect(sampleOpener("Dana Example")).toBe("Hi, this is Dana Example with Formic. I'm trying to reach whoever oversees packing at the Alameda plant. Are you the right person?");
    expect(SAMPLE_ROUTE_LINE).toBe("Company line · Ask for the Alameda plant, then the production or packing manager");
    expect(SAMPLE_QUESTION).toBe("How do finished loaves get packed for wholesale orders today?");
  });

  it("never presupposes a packing step (no bagging in sample phrases or questions)", () => {
    // The sample site makes bread; the question names that product and asks openly how it is packed.
    expect(unsupportedPresuppositions(SAMPLE_QUESTION, ["bread"])).toEqual([]);
    expect(JSON.stringify(SAMPLE)).not.toMatch(/bag/i);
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

  it("crops each picture to the taught control: exactly one ringed target, numbered with its step, in an illustration frame", () => {
    const frames = [...html.matchAll(/role="img"/g)].map((m) => elementAt(html, html.lastIndexOf("<div", m.index!)));
    frames.forEach((frame, i) => {
      expect(frame.match(/class="illus-target[^"]*"/g), `frame ${i + 1}`).toHaveLength(1);
      expect(frame).toMatch(new RegExp(`class="illus-target[^"]*" data-step="${i + 1}"`));
      expect(frame).toMatch(/<div class="illus [^"]*" inert="">/);
      expect(frame).not.toMatch(/bag/i);
    });
  });

  it("shows the specific controls each step names, with the shipping labels", () => {
    const frames = [...html.matchAll(/role="img"/g)].map((m) => elementAt(html, html.lastIndexOf("<div", m.index!)));
    const target = (frame: string) => plain(elementAt(frame, frame.lastIndexOf("<span", frame.indexOf('class="illus-target'))));
    // 1 · the batch action, with one reference row in the Research table's columns.
    expect(target(frames[0])).toBe("Run first research batch");
    expect(plain(frames[0])).toMatch(/Run first research batch Reference company Company brief Matches Example Crackers Co\. Queued Waiting on brief/);
    // 2 · one match row: name and city, the fit sentence, the route with whom to ask for; Evidence & details ringed.
    expect(target(frames[1])).toBe("Evidence & details");
    expect(plain(frames[1])).toMatch(/Example Bakery Co\. Alameda, CA Baking documented here in 2024\. Packing method unconfirmed \(510\) 555-0100 Company line · Ask for the production or packing manager Evidence & details/);
    // 3 · one checked row, the one-line selection bar, then the dialog's commit and the queue link.
    expect(frames[2].match(/<input[^>]*checked=""/g)).toHaveLength(1);
    expect(target(frames[2])).toBe("Add to campaign");
    expect(plain(frames[2])).toMatch(/1 selected Add to campaign Create campaign with 1 facility → Open call queue/);
    expect(frames[2]).not.toMatch(/Review selection|Add to campaign adds/);
    // 4 · the number with Call (ringed) and Copy number, the routing line, then the opener callout.
    expect(target(frames[3])).toBe("Call");
    expect(plain(frames[3])).toContain(`(510) 555-0100 Call Copy number ${SAMPLE_ROUTE_LINE} Say this: ${SAMPLE_OPENER} Once routed, ask: ${SAMPLE_QUESTION}`);
    // 5 · Referral pressed, Add callback on, Save & next ringed.
    expect(frames[4]).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Referral<\/button>/);
    expect(frames[4]).toMatch(/<button[^>]*aria-pressed="true"[^>]*>[\s\S]*?Add callback<\/button>/);
    expect(target(frames[4])).toBe("Save & next");
    // 6 · the due banner: time and zone, the person and who referred them, the prior note.
    expect(plain(frames[5])).toBe(`Example ${SAMPLE.callbackDue} ${SAMPLE.referredName} · ${SAMPLE.referredRole} · Referred by ${SAMPLE.referrer} on ${SAMPLE.referredOn} ${SAMPLE.priorNote}`);
  });

  it("the sample opener names the configured rep when the page passes it", () => {
    const withRep = render({ sdrName: "Dana Example" });
    expect(plain(withRep)).toContain(sampleOpener("Dana Example"));
    expect(plain(withRep)).not.toContain(SAMPLE.exampleRep);
  });

  it("the match picture's scope line names the territory as a value when the page passes it", () => {
    const withTerritory = render({ territoryName: "Harbor District" });
    expect(plain(withTerritory)).toContain("Example bakery plants · 2 eligible · Harbor District");
    expect(plain(html)).toContain("Example bakery plants · 2 eligible Example Bakery Co.");
  });
});
