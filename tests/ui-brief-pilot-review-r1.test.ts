/**
 * Pilot review fixes, round 1 (UI-BRIEF): findings 6, 7, 16, 18 and 19 of the pilot review.
 *
 * - 6: the call-prep "Scripts" disclosure (and the other disclosures added in the pass: Route details, Exact source
 *   text, Every evidence row) carries a chevron, never a bare label or an underlined link (B12).
 * - 7: unconfirmed work steps on the facility's "Why it's on your list" read as one amber line with its words
 *   ("Not confirmed: …"), never grey dashed "Bagging?" chips (decision 10, V10).
 * - 16: the type line never claims a listing that does not exist ("listing says unconfirmed site").
 * - 18: Route details stays open after Cancel or a saved Retire / Restore, and focus returns inside it.
 * - 19: the "Back to <claim>" memory belongs to one page's SourceIndexProvider; it never leaks to another page.
 *
 * No browser: pure models, server renders (react-dom/server) and the CSS that draws the cues. Fixtures only.
 */
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { EvidenceView, FacilityDetail } from "@/lib/api-types";
import { ROUTE_DETAILS_CLOSED, facilityTypeText, routeDetailsReducer, unconfirmedSteps, type RouteDetailsState } from "@/components/facility/facilityModel";
import { tsxRenderer } from "./workflow-render-tsx";
import { NOW, callPrepView, ev, facilityDetail, matchReason, route, src } from "./ui-brief-render-fixtures";
import { readText } from "./helpers/sourceText";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readText(rel);

const renderFacility = (detail: FacilityDetail, from: string | null = null) =>
  tsxRenderer("src/components/facility/FacilityDetail.tsx")("FacilityBody", { detail, from, onReload: () => {}, onReplace: () => {}, now: NOW });

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function slice(html: string, from: string, to?: string): string {
  const a = html.indexOf(from);
  expect(a, from).toBeGreaterThan(-1);
  const b = to ? html.indexOf(to, a + from.length) : -1;
  return html.slice(a, b < 0 ? undefined : b);
}

/** The CSS rule body for an exact selector in a stylesheet ("" when absent). */
function cssRule(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n|\\})\\s*${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/** A CSS-drawn disclosure chevron: a bordered square turned to point right when closed and down when open. */
function expectCssChevron(css: string, base: string) {
  const closed = cssRule(css, `${base} > summary::before`);
  expect(closed, `${base} > summary::before`).toMatch(/content:\s*""/);
  expect(closed).toMatch(/border-right:\s*2px solid currentColor/);
  expect(closed).toMatch(/border-bottom:\s*2px solid currentColor/);
  expect(closed).toMatch(/transform:\s*rotate\(-45deg\)/);
  expect(cssRule(css, `${base}[open] > summary::before`), `${base}[open] > summary::before`).toMatch(/transform:\s*rotate\(45deg\)/);
}

/* ------------------------------------------------------------------ */
/* 6: every disclosure has a disclosure cue                             */
/* ------------------------------------------------------------------ */

describe("finding 6: Scripts and the other new disclosures carry a chevron, not a bare label or a link look", () => {
  const html = renderFacility(facilityDetail({ callPrep: callPrepView() }), "search:ss_snack");

  it("Scripts is a closed disclosure whose summary draws a chevron that turns when open", () => {
    const prep = slice(html, 'id="call-prep"', 'aria-labelledby="match-h"');
    expect(prep).toMatch(/<details class="[^"]+" data-field="scripts"><summary>Scripts<\/summary>/);
    const css = read("src/components/facility/callPrep.module.css");
    expectCssChevron(css, ".scripts");
    // The label reads as a control, not as an empty labelled section: working text, the body indented under it.
    expect(cssRule(css, ".scripts > summary")).toMatch(/min-height:\s*44px/);
    expect(cssRule(css, ".scriptsBody")).toMatch(/22px/);
  });

  it("Route details is a disclosure with a chevron, no longer an underlined link", () => {
    const contacts = slice(html, 'aria-labelledby="contacts-h"', '<summary id="territory-h"');
    expect(contacts).toMatch(/<details class="[^"]+" data-field="route-details"><summary>Route details<\/summary>/);
    const css = read("src/components/facility/facility.module.css");
    expect(cssRule(css, ".routeDetails > summary")).not.toMatch(/text-decoration:\s*underline|var\(--link\)/);
    expectCssChevron(css, ".routeDetails");
  });

  it("Every evidence row and Exact source text show the evidence list's chevron; no underline on a disclosure", () => {
    // A scraped Markdown menu link: shown readable, the exact original text one click away.
    const menu = ev("e_menu", { field: "product", claim: "Product: snack packs", quote: "- [Snack Packs](https://harbor-bakery.fixture.example/snacks)", source: src("menu") });
    const out = renderFacility(facilityDetail({ callPrep: callPrepView(), evidence: [...facilityDetail().evidence, menu] }));
    const summaryBefore = (label: string) => {
      const at = out.indexOf(label);
      expect(at, label).toBeGreaterThan(-1);
      return out.slice(out.lastIndexOf("<summary", at), at);
    };
    expect(summaryBefore("Every evidence row")).toMatch(/^<summary><svg[^>]*lucide-chevron-right/);
    expect(summaryBefore("Exact source text")).toMatch(/^<summary><svg[^>]*lucide-chevron-right/);
    const css = read("src/components/research/Evidence.module.css");
    expect(cssRule(css, ".exact > summary")).not.toMatch(/text-decoration:\s*underline|var\(--link\)/);
    expect(css).toMatch(/\.allRows\[open\] > summary \.chevron,\s*\.exact\[open\] > summary \.chevron\s*\{[^}]*rotate\(90deg\)/);
  });

  it("every <details> on the facility record (with call prep, CRM rows) has a chevron: an icon or a CSS-drawn one", () => {
    const crm = { status: "prospect" as const, owner: "Test Owner (Fixture)", rows: [{ importRowId: "imp_1", tab: "Accounts", raw: { Account: "Harbor Bakery (Fixture)" } }] } as unknown as FacilityDetail["crm"];
    const out = renderFacility(facilityDetail({ callPrep: callPrepView(), crm }), "search:ss_snack");
    const all = [...out.matchAll(/<details([^>]*)><summary([^>]*)>([\s\S]*?)<\/summary>/g)];
    expect(all.length).toBeGreaterThan(8);
    const bare = all
      .filter(([, attrs, , inner]) => !/lucide-chevron-right/.test(inner) && !/data-field="(scripts|route-details)"/.test(attrs) && !/class="[^"]*\bdisclosure\b/.test(attrs))
      .map(([, , , inner]) => text(inner));
    expect(bare).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 7: unconfirmed work steps in amber with their words                  */
/* ------------------------------------------------------------------ */

describe("finding 7: unconfirmed work steps read as one amber 'Not confirmed: …' line, never grey dashed chips", () => {
  const firebrand = facilityDetail({
    callPrep: callPrepView(),
    matchReasons: [matchReason("ss_snack", { searchName: "Snack plants (Fixture)", sharedWorkflow: "Bagging", unconfirmed: ["Bagging?", "Case packing?", "Manual case packing ?", "bagging"] })],
  });

  it("the leading match shows the steps once, without the stored '?', inside the amber Uncertain pattern", () => {
    const match = slice(renderFacility(firebrand, "search:ss_snack"), 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"');
    // Round 2: the line itself is the named "Unconfirmed" group (V10), holding the one amber line, not pills.
    expect(match).toMatch(/<p class="[^"]+" role="group" aria-label="Unconfirmed" data-field="unconfirmed"><span class="uncertain"><svg[\s\S]*?<\/svg><span>Not confirmed: Bagging · Case packing · Manual case packing<\/span><\/span><\/p>/);
    expect(text(match)).not.toMatch(/\?/);
    // No grey dashed pill group any more.
    expect(read("src/components/facility/facility.module.css")).not.toMatch(/\.qChip/);
  });

  it("an 'Also matched in' search shows its own unconfirmed steps the same way", () => {
    const d = facilityDetail({ matchReasons: [matchReason("ss_a"), matchReason("ss_b", { unconfirmed: ["Cartoning?"] })] });
    const match = slice(renderFacility(d, "search:ss_a"), 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"');
    expect(text(slice(match, "Also matched in"))).toContain("Not confirmed: Cartoning");
  });

  it("unconfirmedSteps drops the '?' mark, blanks and repeats (case-insensitive), keeping the first spelling", () => {
    expect(unconfirmedSteps(["Bagging?", " Case  packing ? ", "bagging", "?", ""])).toEqual(["Bagging", "Case packing"]);
    expect(unconfirmedSteps([])).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 16: no invented listing                                              */
/* ------------------------------------------------------------------ */

describe("finding 16: the type line never claims a listing that does not exist", () => {
  it("no stored type: 'Type unconfirmed', never 'listing says unconfirmed site'", () => {
    expect(facilityTypeText({ facilityType: "unconfirmed", typeConfirmed: false, typeBasis: null })).toEqual({ text: "Type unconfirmed", unconfirmed: true });
    expect(facilityTypeText({ facilityType: "unconfirmed", typeConfirmed: false, typeBasis: "identity_unresolved" })).toEqual({ text: "Type unconfirmed (identity unresolved)", unconfirmed: true });
  });

  it("a type the research only inferred (unverified, no basis) is 'possibly', not 'listing says'", () => {
    expect(facilityTypeText({ facilityType: "distribution_center", typeConfirmed: false, typeBasis: null })).toEqual({ text: "Type unconfirmed (possibly a distribution center)", unconfirmed: true });
    expect(facilityTypeText({ facilityType: "co_packer", typeConfirmed: false, typeBasis: null }).text).toBe("Type unconfirmed (possibly a co-packer)");
  });

  it("a listed type on weak evidence or under an identity hold keeps the spec wording (UB7)", () => {
    const listed = { facilityTypeStatus: "published" as const };
    expect(facilityTypeText({ facilityType: "production_plant", typeConfirmed: false, typeBasis: "weak_only", ...listed }).text).toBe("Type unconfirmed (listing says production plant · weak evidence)");
    expect(facilityTypeText({ facilityType: "production_plant", typeConfirmed: false, typeBasis: "identity_unresolved", ...listed }).text).toBe("Type unconfirmed (listing says production plant · identity unresolved)");
    expect(facilityTypeText({ facilityType: "production_plant", typeConfirmed: true, typeBasis: "accepted" })).toEqual({ text: "Production plant", unconfirmed: false });
  });

  it("rendered: an untyped site's record says 'Type unconfirmed' once in call prep (the caveat at the number), and in the Site line without call prep", () => {
    const fac = { facilityType: "unconfirmed" as const, facilityTypeStatus: "hypothesis" as const, typeConfirmed: false, typeBasis: null };
    const prep = callPrepView({ siteVerified: false, verifyQuestion: "Does your team run a bakery at 707 W. Tower Avenue?", caveats: ["Company line", "Type unconfirmed"] });
    const withPrep = text(slice(renderFacility(facilityDetail({ callPrep: prep }, fac)), 'id="call-prep"', 'aria-labelledby="match-h"'));
    expect(withPrep).not.toMatch(/listing says/);
    expect(withPrep.match(/Type unconfirmed/g)).toHaveLength(1);
    const fallback = renderFacility(facilityDetail({}, fac));
    const site = slice(fallback, 'data-prep="site"', 'data-prep="route"');
    expect(text(site)).not.toMatch(/listing says|unconfirmed site/i);
    expect(site).toMatch(/<span class="uncertain"><svg[\s\S]*?<\/svg><span>Type unconfirmed<\/span><\/span>/);
  });
});

/* ------------------------------------------------------------------ */
/* 18: Route details keeps its state and focus                          */
/* ------------------------------------------------------------------ */

describe("finding 18: Route details stays open after Cancel / Retire / Restore and focus stays inside it", () => {
  const run = (...events: Parameters<typeof routeDetailsReducer>[1][]) => events.reduce<RouteDetailsState>(routeDetailsReducer, ROUTE_DETAILS_CLOSED);

  it("closed until the rep opens it; Retire asks inside the open disclosure", () => {
    expect(ROUTE_DETAILS_CLOSED).toEqual({ open: false, confirming: null, focus: null });
    // Round 2: the pressed button leaves with the action row, so focus moves into the confirmation.
    expect(run({ type: "toggle", open: true }, { type: "confirm", kind: "retire" })).toEqual({ open: true, confirming: "retire", focus: "confirm" });
  });

  it("Cancel closes only the confirmation: the disclosure stays open and focus goes back to the button that asked", () => {
    const s = run({ type: "toggle", open: true }, { type: "confirm", kind: "retire" }, { type: "cancel" });
    expect(s).toEqual({ open: true, confirming: null, focus: "action" });
    expect(routeDetailsReducer(s, { type: "focused" })).toEqual({ open: true, confirming: null, focus: null });
    // Restore that affects everyone: the same.
    expect(run({ type: "toggle", open: true }, { type: "confirm", kind: "restore" }, { type: "cancel" })).toEqual({ open: true, confirming: null, focus: "action" });
  });

  it("a saved Retire or Restore keeps it open; focus goes to its summary (the control that survives the reload)", () => {
    expect(run({ type: "toggle", open: true }, { type: "confirm", kind: "retire" }, { type: "saved" })).toEqual({ open: true, confirming: null, focus: "summary" });
    // A Restore with no confirmation step (this pairing only).
    expect(run({ type: "toggle", open: true }, { type: "saved" })).toEqual({ open: true, confirming: null, focus: "summary" });
  });

  it("only the rep closes it; a toggle that changes nothing keeps the same state object (no re-render)", () => {
    const open = run({ type: "toggle", open: true });
    expect(routeDetailsReducer(open, { type: "toggle", open: true })).toBe(open);
    expect(run({ type: "toggle", open: true }, { type: "confirm", kind: "retire" }, { type: "cancel" }, { type: "focused" }, { type: "toggle", open: false }).open).toBe(false);
  });

  it("rendered closed by default and driven by that state, never by the confirmation (the half-controlled open is gone)", () => {
    const d = facilityDetail({ routes: [route("rt_a", { routeType: "company_line", basis: "published" }), route("rt_b", { status: "retired", retiredReason: "manual", retiredAt: "2026-11-18T12:00:00.000Z", callable: false })] });
    const html = tsxRenderer("src/components/facility/ContactsRoutes.tsx")("ContactsRoutes", { detail: d, onReplace: () => {}, onChanged: () => {} });
    const details = [...html.matchAll(/<details([^>]*data-field="route-details"[^>]*)>/g)].map((m) => m[1]);
    expect(details).toHaveLength(2);
    for (const attrs of details) expect(attrs).not.toMatch(/\bopen\b/);
    const source = read("src/components/facility/ContactsRoutes.tsx");
    expect(source).toMatch(/<details className=\{f\.routeDetails\} open=\{details\.open\} onToggle=/);
    expect(source).not.toMatch(/open=\{confirming/);
  });
});

/* ------------------------------------------------------------------ */
/* 19: "Back to <claim>" is scoped to its page                           */
/* ------------------------------------------------------------------ */

const EXTERNAL = ["react", "react/*", "react-dom", "react-dom/*", "next", "next/*", "lucide-react", "server-only"];

/** Compile a small TSX scenario with the project's modules (as workflow-render-tsx does) and return its exports. */
function tsxScenario<T>(contents: string): T {
  const result = buildSync({
    stdin: { contents, resolveDir: ROOT, loader: "tsx", sourcefile: "claim-focus-scenario.tsx" },
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    write: false,
    outdir: path.join(ROOT, ".tsx-render"),
    loader: { ".module.css": "local-css", ".css": "empty" },
    external: EXTERNAL,
    tsconfig: path.join(ROOT, "tsconfig.json"),
    logLevel: "silent",
  });
  const js = result.outputFiles.find((f) => f.path.endsWith(".js"));
  if (!js) throw new Error("esbuild produced no JavaScript");
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const req = createRequire(path.join(ROOT, "package.json"));
  new Function("module", "exports", "require", "__filename", "__dirname", js.text)(mod, mod.exports, req, path.join(ROOT, "claim-focus-scenario.tsx"), ROOT);
  return mod.exports as T;
}

interface Focus {
  anchor: string;
  claimId: number;
  label: string;
}
interface Store {
  get(): Focus | null;
  set(f: Focus | null): void;
}
const scenario = tsxScenario<{
  createClaimFocusStore: () => Store;
  page: (evidence: EvidenceView[], claimId: number, store?: Store) => string;
  twoPages: (evidence: EvidenceView[], briefStore: Store) => string;
}>(`
  import { renderToStaticMarkup } from "react-dom/server";
  import { ClaimAttribution, GroupedEvidence, SourceIndexProvider, createClaimFocusStore } from "@/components/research/Evidence";
  import { sourceIndex } from "@/lib/client/sources";
  export { createClaimFocusStore };
  // One page: a claim attribution (the address, claim n) over the page's own evidence index.
  function Page({ evidence, claimId, store }) {
    const index = sourceIndex(evidence);
    return (
      <SourceIndexProvider index={index} claimFocus={store}>
        <p data-claim="address"><ClaimAttribution evidenceIds={["e_addr"]} claimId={claimId} claimLabel="707 W. Tower Avenue" /></p>
        <GroupedEvidence evidence={evidence} index={index} collapsedSources />
      </SourceIndexProvider>
    );
  }
  export function page(evidence, claimId, store) {
    return renderToStaticMarkup(<Page evidence={evidence} claimId={claimId} store={store} />);
  }
  // The brief (address = claim 1, the store the rep's click wrote to) and then the facility record (fit = claim 1,
  // address = claim 2) with the provider's own store, as after a client-side navigation.
  export function twoPages(evidence, briefStore) {
    return renderToStaticMarkup(
      <>
        <section id="brief"><Page evidence={evidence} claimId={1} store={briefStore} /></section>
        <section id="facility"><Page evidence={evidence} claimId={2} /></section>
      </>,
    );
  }
`);

describe("finding 19: the claim the rep came from is remembered per page, never across pages", () => {
  const evidence = facilityDetail().evidence;
  const BACK = /<a href="#claim-(\d+)" class="text-button [^"]*" data-field="back-to-claim">([^<]*)<\/a>/g;

  it("each page's provider has its own focus store; one page's focus is not another's", () => {
    const brief = scenario.createClaimFocusStore();
    const facility = scenario.createClaimFocusStore();
    brief.set({ anchor: "ex-e_addr", claimId: 1, label: "707 W. Tower Avenue" });
    expect(brief.get()?.claimId).toBe(1);
    expect(facility.get()).toBeNull();
  });

  it("on the page where the rep followed the claim, the excerpt offers Back to that claim", () => {
    const store = scenario.createClaimFocusStore();
    store.set({ anchor: "ex-e_addr", claimId: 1, label: "707 W. Tower Avenue" });
    const html = scenario.page(evidence, 1, store);
    const excerpt = slice(html, '<div id="ex-e_addr"', "</div></li>");
    expect([...excerpt.matchAll(BACK)].map((m) => [m[1], m[2]])).toEqual([["1", "Back to 707 W. Tower Avenue"]]);
    expect(html).toMatch(/<a id="claim-1" href="#ex-e_addr"/);
  });

  it("the next page (the facility record) shows no Back link for the same excerpt, so it never points at its #claim-1 (the fit)", () => {
    const brief = scenario.createClaimFocusStore();
    brief.set({ anchor: "ex-e_addr", claimId: 1, label: "707 W. Tower Avenue" });
    const html = scenario.twoPages(evidence, brief);
    const onBrief = slice(html, '<section id="brief">', '<section id="facility">');
    const onFacility = slice(html, '<section id="facility">');
    expect([...onBrief.matchAll(BACK)]).toHaveLength(1);
    expect(onFacility).toContain('<div id="ex-e_addr"');
    expect([...onFacility.matchAll(BACK)]).toHaveLength(0);
    // The real facility record, rendered after the brief's focus was set, offers none either.
    expect(renderFacility(facilityDetail())).not.toContain('data-field="back-to-claim"');
  });

  it("no module-level focus: the memory lives in the provider (React state), not in a module variable", () => {
    const source = read("src/components/research/Evidence.tsx");
    expect(source).not.toMatch(/^let\s+\w*[Ff]ocus/m);
    expect(source).toMatch(/const \[own\] = useState\(createClaimFocusStore\)/);
  });
});
