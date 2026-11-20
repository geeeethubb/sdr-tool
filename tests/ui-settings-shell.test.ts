/**
 * Visual system and app shell (spec §1, §5 "Settings and navigation"; docs/audit/analysis/U2-ui.md §1):
 * every destination has a visible text label (utilities included) and a clear current-page state; globals.css
 * carries the type scale, underlined links, 2px/2px focus, token-based disabled states (no opacity) and no
 * hard-coded colors outside :root; the token pairs used for text, focus and disabled states meet WCAG contrast.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { tsxRenderer } from "./workflow-render-tsx";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const CSS = read("src/app/globals.css");
const ROOT_BLOCK = CSS.slice(CSS.indexOf(":root {"), CSS.indexOf("}", CSS.indexOf(":root {")) + 1);
const AFTER_ROOT = CSS.slice(CSS.indexOf(ROOT_BLOCK) + ROOT_BLOCK.length);

/** The declaration block of the first rule whose selector list matches exactly. */
function rule(css: string, selector: string): string {
  const i = css.indexOf(`\n${selector} {`);
  expect(i, `rule ${selector}`).toBeGreaterThan(-1);
  return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
}

const render = (currentPath: string) => tsxRenderer("src/components/shell/AppHeader.tsx")("AppHeader", { currentPath });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("app header", () => {
  it("names every destination in visible text, utilities included (no icon-only links)", () => {
    const html = render("/calls");
    for (const label of ["Calls", "Research", "Campaigns", "Workflow"]) {
      expect(html).toMatch(new RegExp(`<a [^>]*class="tab"[^>]*>(<svg.*?</svg>)?${label}</a>`, "s"));
    }
    const utils = html.slice(html.indexOf('aria-label="Utilities"'), html.indexOf("</nav>", html.indexOf('aria-label="Utilities"')));
    for (const [href, label] of [
      ["/handoffs", "Handoffs"],
      ["/metrics", "Pilot metrics"],
      ["/settings", "Settings"],
    ]) {
      expect(utils).toMatch(new RegExp(`<a class="util-link" href="${href}">(<svg.*?</svg>)?${label}</a>`, "s"));
    }
    // No aria-label or title overrides the visible words on any nav link.
    expect(html).not.toMatch(/<a [^>]*class="(tab|util-link)"[^>]*aria-label=/);
  });

  it("the narrow-screen More menu shows the word More and keeps an accessible name that starts with it", () => {
    const html = render("/calls");
    expect(html).toMatch(/<summary class="header-more-btn" aria-label="More: Handoffs, Pilot metrics, Settings">More<svg/);
    expect(text(html.slice(html.indexOf('class="header-more-menu"')))).toContain("Handoffs Pilot metrics Settings");
  });

  it("marks the current page with aria-current, in the tabs, the utility links and the More menu", () => {
    const current = (html: string) => (html.match(/<a [^>]*>/g) ?? []).filter((a) => a.includes('aria-current="page"')).map((a) => /href="([^"]+)"/.exec(a)?.[1]);
    const settings = render("/settings");
    expect(current(settings)).toEqual(["/settings", "/settings"]); // utility link + More menu item
    expect(settings).toMatch(/<summary class="header-more-btn" aria-label="[^"]*\(current page: Settings\)" data-current="true">/);
    expect(current(render("/facilities/fac_1"))).toEqual(["/research"]);
    expect(current(render("/campaigns/c1"))).toEqual(["/campaigns"]);
    expect(render("/calls")).not.toContain('data-current="true"');
  });

  it("shows text-labeled utilities at >=1100 and the More menu below that; tabs drop icons only on phones", () => {
    const wideOnly = CSS.slice(CSS.indexOf("@media (max-width: 1099px)"));
    expect(rule(wideOnly, "  .header-utils")).toContain("display: none");
    expect(rule(wideOnly, "  .header-more")).toContain("display: block");
    const phone = CSS.slice(CSS.indexOf("@media (max-width: 720px) {\n  .app-header"));
    expect(rule(phone, "  .tab .tab-icon")).toContain("display: none");
    expect(rule(CSS, ".tab[aria-current=\"page\"]")).toMatch(/border-bottom-color: var\(--text\)/);
  });
});

describe("globals.css", () => {
  it("sets the type scale: 16px / 1.5 body, 14px metadata, 20px section and 24px page titles, 70ch prose", () => {
    const htmlBody = CSS.slice(CSS.indexOf("html,\nbody {"), CSS.indexOf("}", CSS.indexOf("html,\nbody {")));
    expect(htmlBody).toContain("font-size: 16px;");
    expect(htmlBody).toContain("line-height: 1.5;");
    expect(rule(CSS, ".small")).toContain("font-size: 14px");
    expect(rule(CSS, "h1")).toContain("font-size: 24px");
    expect(rule(CSS, "h2")).toContain("font-size: 20px");
    expect(rule(CSS, ".prose")).toContain("max-width: 70ch");
  });

  it("underlines links in text and draws focus as a 2px outline with a 2px offset", () => {
    const a = rule(CSS, ":where(a)");
    expect(a).toContain("text-decoration-line: underline");
    expect(a).toContain("color: var(--link)");
    const focus = rule(CSS, ":focus-visible");
    expect(focus).toContain("outline: 2px solid var(--focus)");
    expect(focus).toContain("outline-offset: 2px");
    expect(CSS).toMatch(/\.btn-primary:focus-visible,[^{]*\{[^}]*box-shadow: inset 0 0 0 2px var\(--focus-on-fill\)/);
  });

  it("styles disabled controls with the disabled tokens, never opacity", () => {
    const disabled = CSS.slice(CSS.indexOf(".btn:disabled,"), CSS.indexOf("}", CSS.indexOf(".btn:disabled,")));
    expect(disabled).toContain("background: var(--disabled-bg)");
    expect(disabled).toContain("color: var(--disabled-text)");
    expect(disabled).toContain("border-color: var(--disabled-border)");
    expect(AFTER_ROOT).not.toMatch(/opacity\s*:/);
    for (const rel of [
      "src/components/calls/calls.module.css",
      "src/components/calls/metrics.module.css",
      "src/components/campaigns/campaigns.module.css",
      "src/components/handoff/handoff.module.css",
      "src/components/settings/settings.module.css",
    ]) {
      expect(read(rel), rel).not.toMatch(/opacity\s*:/);
    }
  });

  it("uses tokens instead of hard-coded colors outside :root", () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(strip(AFTER_ROOT)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    for (const rel of [
      "src/components/calls/calls.module.css",
      "src/components/calls/metrics.module.css",
      "src/components/campaigns/campaigns.module.css",
      "src/components/handoff/handoff.module.css",
      "src/components/settings/settings.module.css",
    ]) {
      expect(strip(read(rel)), rel).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    }
  });

  it("defines the three layout tiers: wide >=1100, side panel 721-1099, phone <=720", () => {
    expect(CSS).toContain("@media (min-width: 1100px)");
    expect(CSS).toContain("@media (max-width: 1099px)");
    expect(CSS).toContain("@media (max-width: 720px)");
  });
});

/* ------------------------------------------------------------------ */
/* Contrast of the token pairs in use (WCAG 2.2 relative luminance)    */
/* ------------------------------------------------------------------ */

function token(name: string): string {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i").exec(ROOT_BLOCK);
  if (!m) throw new Error(`token --${name} not a hex color`);
  return m[1];
}
function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("token contrast (U2 §1.4)", () => {
  it.each([
    ["text", "surface", 4.5],
    ["text", "bg", 4.5],
    ["text", "ref-bg", 4.5],
    ["text-2", "surface-2", 4.5],
    ["text-2", "select-bg", 4.5],
    ["text-3", "surface", 4.5],
    ["text-3", "surface-2", 4.5],
    ["link", "bg", 4.5],
    ["link", "ref-bg", 4.5],
    ["link-hover", "surface-2", 4.5],
    ["accent-ink", "accent", 4.5],
    ["accent-ink", "accent-hover", 4.5],
    ["disabled-text", "disabled-bg", 4.5],
    ["disabled-text", "surface", 4.5],
    ["focus", "bg", 3],
    ["focus-on-fill", "accent", 3],
    ["border-control", "surface", 3],
    ["border-control", "bg", 3],
    ["ok", "ok-bg", 4.5],
    ["warn", "warn-bg", 4.5],
    ["bad", "bad-bg", 4.5],
    ["info", "info-bg", 4.5],
  ])("%s on %s ≥ %s:1", (fg, bg, min) => {
    expect(ratio(token(fg), token(bg))).toBeGreaterThanOrEqual(min as number);
  });
});
