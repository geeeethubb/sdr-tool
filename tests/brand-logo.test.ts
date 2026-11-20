/**
 * Logo + favicon: one silhouette, one colour per rendering, no text/gradients in the mark, files in sync with the
 * shared geometry, and the React component's accessibility contract.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { FAVICON_PATH, FAVICON_VIEWBOX, MARK_CHARCOAL, MARK_ORANGE, MARK_PATH, MARK_VIEWBOX } from "@/components/brand/mark";

import { tsxRenderer } from "./workflow-render-tsx";

const ROOT = path.resolve(__dirname, "..");
const renderLogo = (props: { size?: number; title?: string }) => tsxRenderer("src/components/brand/Logo.tsx")("Logo", props);
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const FORBIDDEN = /<(linearGradient|radialGradient|pattern|image|filter|mask|clipPath|foreignObject|script)\b|url\(|href=/i;

/** Distinct colours used in an SVG (fill/stroke attributes and CSS). */
function colours(svg: string): string[] {
  const found = new Set<string>();
  for (const m of svg.matchAll(/(?:fill|stroke)\s*[:=]\s*"?\s*(#[0-9a-f]{3,8}|currentColor|none)/gi)) found.add(m[1].toUpperCase());
  return [...found];
}

describe("mark geometry", () => {
  it("is one closed subpath on whole-unit (or half-unit) coordinates inside its grid", () => {
    for (const [d, size] of [
      [MARK_PATH, 24],
      [FAVICON_PATH, 16],
    ] as const) {
      expect(d.match(/M/g)).toHaveLength(1); // one silhouette
      expect(d.trim().endsWith("Z")).toBe(true);
      const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      for (const n of nums) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(size);
        expect(Number.isInteger(n * 2)).toBe(true);
      }
    }
    expect(MARK_VIEWBOX).toBe("0 0 24 24");
    expect(FAVICON_VIEWBOX).toBe("0 0 16 16");
  });

  /** Straight segments of an absolute M/H/V/L/A/Z path. */
  function straightEdges(d: string): { kind: "H" | "V" | "L"; from: [number, number]; to: [number, number] }[] {
    const tokens = d.match(/[MHVLAZ]|-?\d+(?:\.\d+)?/g) ?? [];
    const edges: { kind: "H" | "V" | "L"; from: [number, number]; to: [number, number] }[] = [];
    let cur: [number, number] = [0, 0];
    let start: [number, number] = [0, 0];
    let i = 0;
    const num = () => Number(tokens[i++]);
    while (i < tokens.length) {
      const cmd = tokens[i++];
      if (cmd === "M") cur = start = [num(), num()];
      else if (cmd === "H") edges.push({ kind: "H", from: cur, to: (cur = [num(), cur[1]]) });
      else if (cmd === "V") edges.push({ kind: "V", from: cur, to: (cur = [cur[0], num()]) });
      else if (cmd === "L") edges.push({ kind: "L", from: cur, to: (cur = [num(), num()]) });
      else if (cmd === "A") {
        i += 5; // rx ry rotation large-arc sweep
        cur = [num(), num()];
      } else if (cmd === "Z") {
        if (cur[0] !== start[0] || cur[1] !== start[1]) edges.push({ kind: "L", from: cur, to: start });
        cur = start;
      } else throw new Error(`unexpected path token ${cmd}`);
    }
    return edges;
  }

  it.each([
    ["favicon @16px (1 unit = 1 px)", FAVICON_PATH, 1],
    ["mark @24px (1 unit = 1 px)", MARK_PATH, 1],
    ["mark @16px (1 unit = 2/3 px)", MARK_PATH, 2 / 3],
  ])("keeps straight edges on the pixel grid: %s", (_name, d, scale) => {
    const onGrid = (v: number) => Math.abs(v * scale - Math.round(v * scale)) < 1e-9;
    const edges = straightEdges(d);
    expect(edges.length).toBeGreaterThanOrEqual(4);
    for (const e of edges) {
      if (e.kind === "H") expect(onGrid(e.from[1])).toBe(true); // horizontal edge: its y must be whole
      if (e.kind === "V") expect(onGrid(e.from[0])).toBe(true); // vertical edge: its x must be whole
      if (e.kind === "L") for (const v of [...e.from, ...e.to]) expect(onGrid(v)).toBe(true); // diagonal ends
    }
  });

  it("draws the tail as a 45° diagonal ending in a squared, flat foot", () => {
    for (const d of [MARK_PATH, FAVICON_PATH]) {
      const edges = straightEdges(d);
      const diag = edges.filter((e) => e.kind === "L");
      expect(diag).toHaveLength(1);
      const [x0, y0] = diag[0].from;
      const [x1, y1] = diag[0].to;
      expect(Math.abs(x1 - x0)).toBe(Math.abs(y1 - y0));
      const idx = edges.indexOf(diag[0]);
      expect(edges[idx + 1].kind).toBe("H"); // flat foot
      expect(edges[idx + 2].kind).toBe("V"); // square corner: foot meets the straight right side at 90°
    }
  });
});

describe("SVG files", () => {
  it("public/logo-mark.svg is the charcoal mark only", () => {
    const svg = read("public/logo-mark.svg");
    expect(svg).toContain(`viewBox="${MARK_VIEWBOX}"`);
    expect(svg).toContain(`d="${MARK_PATH}"`);
    expect(colours(svg)).toEqual([MARK_CHARCOAL]);
    expect(svg).not.toMatch(/<text\b/);
    expect(svg).not.toMatch(FORBIDDEN);
    expect(svg).toMatch(/<title>SDR Workbench<\/title>/);
  });

  it("public/logo.svg is the charcoal mark + wordmark lockup", () => {
    const svg = read("public/logo.svg");
    expect(svg).toContain(`d="${MARK_PATH}"`);
    expect(colours(svg)).toEqual([MARK_CHARCOAL]);
    expect(svg).toMatch(/<text\b[^>]*>SDR Workbench<\/text>/);
    expect(svg).not.toMatch(FORBIDDEN);
  });

  it("src/app/icon.svg is the 16-grid mark: charcoal, orange only for dark browser chrome", () => {
    const svg = read("src/app/icon.svg");
    expect(svg).toContain(`viewBox="${FAVICON_VIEWBOX}"`);
    expect(svg).toContain(`d="${FAVICON_PATH}"`);
    expect(svg).toMatch(/<path fill="#202623"/);
    expect(svg).toMatch(/@media \(prefers-color-scheme: dark\)\s*\{\s*path\s*\{\s*fill:\s*#FF681D;/);
    expect(colours(svg).sort()).toEqual([MARK_CHARCOAL, MARK_ORANGE].sort());
    expect(svg.match(/<path\b/g)).toHaveLength(1);
    expect(svg).not.toMatch(/<text\b/);
    expect(svg).not.toMatch(FORBIDDEN);
    expect(svg).not.toMatch(/<rect\b/); // no tile behind the mark (keeps it unlike Formic's and YC's squares)
  });
});

describe("<Logo />", () => {
  it("is decorative by default and draws in currentColor", () => {
    const html = renderLogo({ size: 24 });
    expect(html).toMatch(/^<svg\b/);
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
    expect(html).toContain(`viewBox="${MARK_VIEWBOX}"`);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain("role=");
    expect(html).not.toContain("<title>");
    expect(html).toContain(`<path fill="currentColor" d="${MARK_PATH}"></path>`);
    expect(html.match(/<path\b/g)).toHaveLength(1);
  });

  it("becomes a named image when titled", () => {
    const html = renderLogo({ size: 32, title: "SDR Workbench" });
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="SDR Workbench"');
    expect(html).toContain("<title>SDR Workbench</title>");
    expect(html).not.toContain("aria-hidden");
    expect(html).toContain('width="32"');
  });

  it("treats a blank title as decorative", () => {
    const html = renderLogo({ title: "  " });
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('width="24"');
  });
});
