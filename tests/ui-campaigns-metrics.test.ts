/**
 * Pilot metrics: lead with completed attempts, people reached and next steps as plain counts with their
 * denominators in words; dials (dialer / copy) are a quieter figure on the same row, not attempts; the counting
 * definition appears once with the full rules behind "How these are counted" (V30, V31); an empty range says so and
 * links to Calls; the detailed tables sit underneath. No scores. (Formatting helpers: tests/ui-campaigns.test.ts.)
 */
import { describe, expect, it } from "vitest";
import { ratioText } from "../src/components/calls/metricsFormat";
import { COUNTING_DEFINITION, COUNTING_RULES, HOW_COUNTED } from "../src/lib/client/vocabulary";
import { metrics } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const render = (data: unknown) => tsxRenderer("src/components/calls/PilotMetrics.tsx")("MetricsBody", { data });

describe("ratioText", () => {
  it("states the denominator in words", () => {
    expect(ratioText({ count: 12, denominator: 40, label: "of completed attempts" })).toBe("12 of 40 completed attempts (30%)");
    expect(ratioText({ count: 0, denominator: 0, label: "of completed attempts" })).toBe("0 of 0 completed attempts");
    expect(ratioText({ count: 2, denominator: 5, label: "reached calls" })).toBe("2 of 5 reached calls (40%)");
  });
});

describe("metrics markup", () => {
  it("leads with attempts, people reached and next steps, then dials as a quieter figure on the same row", () => {
    const r = (count: number, denominator: number) => ({ count, denominator, label: "of completed attempts" });
    const html = render(
      metrics({ completedAttempts: 40, reachedPerson: r(12, 40), openedNextStep: r(5, 40), dialsOpened: 55, byOutcome: [{ outcome: "voicemail", count: 20 }] }),
    );
    const t = text(html);
    const order = ["Completed attempts 40", "Reached a person 12 12 of 40 completed attempts (30%)", "Opened a next step 5 5 of 40 completed attempts (13%)", "Dials opened 55 Not attempts"].map((s) => t.indexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Exactly three lead figures (ui-browser counts them); dials sit in the same list, quieter.
    expect(html.match(/data-figure="/g)).toHaveLength(3);
    const figures = html.slice(html.indexOf("<dl"), html.indexOf("</dl>"));
    expect(figures).toContain('data-quiet-figure="dials"');
    expect(html).toMatch(/<details class="disclosure" open=""><summary>Detailed tables<\/summary>/);
    expect(t).not.toContain("No completed attempts in this range");
  });

  it("states the counting definition once, with the full rules behind How these are counted (V31)", () => {
    const html = render(metrics({ completedAttempts: 3, dialsOpened: 7 }));
    const t = text(html);
    expect(t.split(COUNTING_DEFINITION)).toHaveLength(2);
    expect(html).toMatch(/<p [^>]*data-field="counting-definition"[^>]*>/);
    expect(t).toContain(HOW_COUNTED);
    for (const rule of COUNTING_RULES) expect(t).toContain(rule.replace(/'/g, "&#x27;"));
    // The old restatements are gone.
    for (const old of ["Calls with a saved outcome", "dialer or copy actions, not attempts", "Numbers appear after you save an outcome", "Dialer or copy; not attempts"]) {
      expect(t).not.toContain(old);
    }
  });

  it("an empty range says so in the page composition, links to Calls, and folds the zero tables", () => {
    const html = render(metrics({ dialsOpened: 2 }));
    const t = text(html);
    expect(html).toMatch(/<section class="empty-page" data-empty-state="" data-state="no_attempts"><h2[^>]*>No completed attempts in this range\.<\/h2>/);
    expect(html).toMatch(/<a [^>]*href="\/calls"[^>]*>.*Open Calls<\/a>/s);
    expect(html).toMatch(/<details class="disclosure"><summary>Detailed tables<\/summary>/);
    // A dial without a saved outcome is still not an attempt.
    expect(t).toContain("Completed attempts 0");
    expect(t).toContain("Dials opened 2 Not attempts");
  });

  it("shows plain counts, never a score", () => {
    const html = render(metrics({ completedAttempts: 3 }));
    expect(html).not.toMatch(/\bscore\b/i);
  });
});
