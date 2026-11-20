/**
 * Pilot metrics: lead with completed attempts, people reached and next steps as plain counts with their
 * denominators in words; keep dials (dialer / copy) apart from attempts; an empty range says when numbers appear and
 * links to Calls; the detailed tables sit underneath. No scores. (Formatting helpers: tests/ui-campaigns.test.ts.)
 */
import { describe, expect, it } from "vitest";
import { ratioText } from "../src/components/calls/metricsFormat";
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
  it("leads with attempts, people reached and next steps, then dials apart from attempts", () => {
    const r = (count: number, denominator: number) => ({ count, denominator, label: "of completed attempts" });
    const html = render(
      metrics({ completedAttempts: 40, reachedPerson: r(12, 40), openedNextStep: r(5, 40), dialsOpened: 55, byOutcome: [{ outcome: "voicemail", count: 20 }] }),
    );
    const t = text(html);
    const order = ["Completed attempts 40", "Reached a person 12 12 of 40 completed attempts (30%)", "Opened a next step 5 5 of 40 completed attempts (13%)", "Dials opened: 55 — dialer or copy actions, not attempts"].map((s) => t.indexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toMatch(/<details class="disclosure" open=""><summary>Detailed tables<\/summary>/);
    expect(t).not.toContain("No completed attempts in this range");
  });

  it("an empty range says when numbers appear, links to Calls, and folds the zero tables", () => {
    const html = render(metrics({ dialsOpened: 2 }));
    const t = text(html);
    expect(t).toContain("No completed attempts in this range. Numbers appear after you save an outcome in Calls.");
    expect(html).toMatch(/<a [^>]*href="\/calls"[^>]*>.*Open Calls<\/a>/s);
    expect(html).toMatch(/<details class="disclosure"><summary>Detailed tables<\/summary>/);
    // A dial without a saved outcome is still not an attempt.
    expect(t).toContain("Completed attempts 0");
    expect(t).toContain("Dials opened: 2");
  });

  it("shows plain counts, never a score", () => {
    const html = render(metrics({ completedAttempts: 3 }));
    expect(html).not.toMatch(/\bscore\b/i);
  });
});
