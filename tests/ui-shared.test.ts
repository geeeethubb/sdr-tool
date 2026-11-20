/**
 * Shared UI (docs/pilot/IMPLEMENTATION_PLAN.md B12, F9): EmptyState page composition (and the legacy panel),
 * Uncertain, plain-metadata ProvenanceBadge / EvidenceBadge, icon sizes, the hash-target helper, and V1 (Inter +
 * lucide outline icons) still holding. FOUNDATION owns this file; others request changes through HANDOFF.md.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { tsxRenderer } from "./workflow-render-tsx";
import { ICON, ICON_LG, Icons } from "@/components/ui/icons";
import { openHashTarget } from "@/components/ui/hashTarget";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const ui = () => tsxRenderer("src/components/ui/index.tsx");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("EmptyState", () => {
  it("with a title: a start-aligned page composition (heading, one sentence, actions, secondary), data hooks on the root", () => {
    const html = ui()("EmptyState", {
      title: "No eligible facilities yet",
      children: "Find plants to build a call list.",
      state: "no_research",
    });
    expect(html).toMatch(/^<section class="empty-page" data-empty-state="" data-state="no_research">/);
    expect(html).toMatch(/<h2 class="empty-page-title[^"]*"[^>]*>No eligible facilities yet<\/h2>/);
    expect(html).toContain('<p class="empty-page-text">Find plants to build a call list.</p>');
    expect(html).not.toContain('class="empty"');
  });

  it("heading level 3 when asked", () => {
    expect(ui()("EmptyState", { title: "Nothing here", headingLevel: 3 })).toMatch(/<h3 class="empty-page-title/);
  });

  it("without a title: the legacy panel keeps working", () => {
    const html = ui()("EmptyState", { children: "No campaigns yet." });
    expect(html).toMatch(/^<div class="empty" data-empty-state="">/);
    expect(text(html)).toBe("No campaigns yet.");
  });
});

describe("Uncertain", () => {
  it("amber words with an icon, never color alone; optional tint and title", () => {
    const html = ui()("Uncertain", { children: "Packing method unconfirmed", title: "No source confirms how packing is done here" });
    expect(html).toMatch(/^<span class="uncertain" title="No source confirms how packing is done here"><svg/);
    expect(text(html)).toBe("Packing method unconfirmed");
    expect(ui()("Uncertain", { children: "Site unverified", tint: true })).toMatch(/^<span class="uncertain uncertain--tint"/);
  });
});

describe("badges as plain metadata (decision 10)", () => {
  it("ProvenanceBadge: icon + words, no pill; the words are unchanged", () => {
    const html = ui()("ProvenanceBadge", { provenance: "live", date: "2026-11-19" });
    expect(html).not.toContain("pill");
    expect(html).toContain('class="meta');
    expect(html).toContain("<svg");
    expect(text(html)).toBe("Live research · Nov 19, 2026");
  });

  it("ProvenanceBadge: a fixture keeps the warn pill", () => {
    const html = ui()("ProvenanceBadge", { provenance: "fixture" });
    expect(html).toContain('class="pill pill-warn"');
    expect(text(html)).toBe("Fixture (test data)");
  });

  it("EvidenceBadge: published / confirmed as plain text, a hypothesis as Uncertain", () => {
    const pub = ui()("EvidenceBadge", { status: "published" });
    expect(pub).not.toContain("pill");
    expect(text(pub)).toBe("Published");
    const hyp = ui()("EvidenceBadge", { status: "hypothesis" });
    expect(hyp).toMatch(/^<span class="uncertain"/);
    expect(text(hyp)).toBe("Unverified");
  });
});

describe("icons", () => {
  it("16 / 18 px, one icon per meaning", () => {
    expect(ICON).toBe(16);
    expect(ICON_LG).toBe(18);
    expect(Object.keys(Icons).sort()).toEqual(["back", "brief", "evidence", "example", "expand", "external", "loading", "logOutcome", "route", "site", "uncertain"]);
  });
});

/* ------------------------------------------------------------------ */
/* openHashTarget against a minimal fake DOM (the suite runs in node)  */
/* ------------------------------------------------------------------ */

class FakeEl {
  attrs = new Map<string, string>();
  tabIndex = 0;
  focused = false;
  listeners = new Map<string, () => void>();
  constructor(
    public id: string,
    public parentElement: FakeEl | null = null,
    public tag = "div",
  ) {}
  matches(sel: string) {
    return sel.split(",").some((s) => s.trim() === this.tag);
  }
  querySelector() {
    return null;
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    return { top: 20 };
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  focus() {
    this.focused = true;
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
}
class FakeDetails extends FakeEl {
  open = false;
}

const g = globalThis as Record<string, unknown>;
const saved = { document: g.document, window: g.window, HTMLDetailsElement: g.HTMLDetailsElement, getComputedStyle: g.getComputedStyle };
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete g[k];
    else g[k] = v;
  }
});

describe("openHashTarget", () => {
  it("returns false outside a browser or when the id is not in the DOM", () => {
    expect(openHashTarget("#needs-review")).toBe(false);
    g.document = { getElementById: () => null, documentElement: {} };
    expect(openHashTarget("#needs-review")).toBe(false);
  });

  it("opens ancestor <details>, marks the target focused and moves focus to it until blur", () => {
    const outer = new FakeDetails("evidence", null, "details");
    const target = new FakeEl("ex-ev_1", outer);
    let scrolled = 0;
    g.HTMLDetailsElement = FakeDetails;
    g.window = { scrollBy: () => (scrolled += 1) };
    g.getComputedStyle = () => ({ getPropertyValue: () => "56px" });
    g.document = { getElementById: (id: string) => (id === "ex-ev_1" ? target : null), documentElement: {} };
    expect(openHashTarget("#ex-ev_1")).toBe(true);
    expect(outer.open).toBe(true);
    expect(target.getAttribute("data-focused")).toBe("true");
    expect(target.tabIndex).toBe(-1);
    expect(target.focused).toBe(true);
    expect(scrolled).toBe(1); // pulled below the sticky header
    target.listeners.get("blur")?.();
    expect(target.getAttribute("data-focused")).toBeNull();
  });
});

describe("V1: Inter and lucide outline icons still hold", () => {
  it("layout imports Inter; --font starts with Inter; icons come only from lucide-react; lucide version unchanged", () => {
    expect(read("src/app/layout.tsx")).toContain('import "@fontsource-variable/inter";');
    expect(read("src/app/globals.css")).toMatch(/--font:\s*"Inter Variable", Inter,/);
    const imports = [...read("src/components/ui/icons.ts").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual(["lucide-react"]);
    expect(JSON.parse(read("package.json")).dependencies["lucide-react"]).toBe("^1.75.0");
  });
});

describe("Type follows the rep's text size (QA finding 4, decision 10)", () => {
  const css = () => read("src/app/globals.css");
  const rootBlock = () => {
    const c = css();
    const start = c.indexOf(":root {");
    return c.slice(start, c.indexOf("\n}", start));
  };

  it("the type tokens are rem (28 / 20 / 16 / 14 / 13 px at the default root; 26 px title at <=720)", () => {
    const root = rootBlock();
    expect(root).toMatch(/--fs-title:\s*1\.75rem;/);
    expect(root).toMatch(/--fs-section:\s*1\.25rem;/);
    expect(root).toMatch(/--fs-body:\s*1rem;/);
    expect(root).toMatch(/--fs-meta:\s*0\.875rem;/);
    expect(root).toMatch(/--fs-tag:\s*0\.8125rem;/);
    const c = css();
    const phone = c.slice(c.indexOf("@media (max-width: 720px) {\n  :root {"));
    expect(phone.slice(0, phone.indexOf("}"))).toMatch(/--fs-title:\s*1\.625rem;/);
  });

  it("the root never pins a px font size, and globals.css sets no font size in px", () => {
    const c = css();
    const htmlBody = c.slice(c.indexOf("html,\nbody {"), c.indexOf("}", c.indexOf("html,\nbody {")));
    expect(htmlBody).toContain("font-size: 100%;");
    expect(c).not.toMatch(/font-size:\s*[0-9.]+px/);
    expect(c).not.toMatch(/--fs-[a-z]+:\s*[0-9.]+px/);
  });

  it("empty-state actions wrap (a stored search name up to 80 characters never scrolls the page sideways)", () => {
    const c = css();
    const at = c.indexOf(".empty-page .empty-page-actions .btn");
    expect(at).toBeGreaterThan(-1);
    const rule = c.slice(at, c.indexOf("}", at));
    expect(rule).toContain("white-space: normal");
    expect(rule).toContain("max-width: 100%");
  });
});
