/**
 * Provider status and citations in the UI: Claude web search status lines and Settings rows (Setup needed with
 * the exact action, the last setup error with its date, Apollo optional), result-count rules ("0 matches" only for
 * a succeeded search), and the saved-search result row / brief lines that put a clickable source with its date
 * beside each factual claim. Quotes are untrusted text: they only ever appear escaped.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { BriefView, EvidenceView, ProviderStatus, SearchResultView, SourceView } from "@/lib/api-types";
import type { BriefContent } from "@/lib/types";
import {
  addEnvAction,
  liveResearchState,
  providerName,
  providerRows,
  setupErrorText,
  setupLine,
} from "@/components/research/liveResearch";
import {
  addressEvidence,
  addressField,
  askForText,
  citedSources,
  claimDate,
  emptyResultsText,
  openingQuestionText,
  resultCountText,
  shortClaimDate,
  sourceDomain,
  sourceTooltip,
  whatHappensField,
} from "@/components/research/matchFields";
import { UNVERIFIED } from "@/lib/client/vocabulary";
import { tsxRenderer } from "./workflow-render-tsx";
import { readText } from "./helpers/sourceText";

const ROOT = path.resolve(__dirname, "..");

function status(search: Partial<ProviderStatus["search"]> = {}, over: Partial<ProviderStatus> = {}): ProviderStatus {
  return {
    search: { provider: "claude", configured: true, label: "Claude web search · claude-opus-5-5", model: "claude-opus-5-5", lastSetupError: null, ...search },
    apollo: { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: { provider: "none", configured: false },
    sdrName: "Nick",
    callbackNumber: null,
    ...over,
  };
}
const MISSING = status({ provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model: null });
const REJECTED = status({ lastSetupError: { message: "Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local", at: "2026-11-18T17:00:00.000Z" } });
const SEARCH_OFF = status({
  lastSetupError: {
    message: "Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities)",
    at: "2026-11-17T09:00:00.000Z",
  },
});

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

describe("live research state", () => {
  it("configured Claude web search is ready, with its model", () => {
    const st = liveResearchState(status());
    expect(st).toMatchObject({ kind: "ready", setupNeeded: false, label: "Claude web search · claude-opus-5-5", model: "claude-opus-5-5", action: null });
    expect(setupLine(status())).toBeNull();
  });

  it("a missing key is Setup needed with the exact action", () => {
    const st = liveResearchState(MISSING);
    expect(st).toMatchObject({ kind: "missing_key", setupNeeded: true, action: "Add ANTHROPIC_API_KEY to .env.local, then restart the app" });
    expect(setupLine(MISSING)).toBe("Live research: Setup needed — Add ANTHROPIC_API_KEY to .env.local, then restart the app");
    expect(addEnvAction("APOLLO_API_KEY")).toBe("Add APOLLO_API_KEY to .env.local, then restart the app");
  });

  it("a setup error with a configured key (rejected key, web search off) is Setup needed with its message", () => {
    expect(liveResearchState(REJECTED)).toMatchObject({ kind: "setup_error", setupNeeded: true });
    expect(setupLine(REJECTED)).toBe("Live research: Setup needed — Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local");
    expect(setupLine(SEARCH_OFF)).toContain("Claude Console (Settings → Capabilities)");
    expect(setupErrorText(liveResearchState(SEARCH_OFF).error)).toMatch(/Capabilities\) · Nov 17$/);
  });

  it("fixture mode is labeled test data and never asks for setup", () => {
    const fx = status({ provider: "fixture", configured: true, label: "Fixture corpus (test data)", model: null });
    expect(liveResearchState(fx)).toMatchObject({ kind: "fixture", setupNeeded: false });
    expect(setupLine(fx)).toBeNull();
  });

  it("SEARCH_PROVIDER=none says how to turn live research back on", () => {
    const off = status({ provider: "none", configured: false, label: "Off (SEARCH_PROVIDER=none)", model: null });
    expect(setupLine(off)).toBe("Live research: Setup needed — Remove SEARCH_PROVIDER=none from .env.local, then restart the app");
  });

  it("unknown status (still loading) asks for nothing", () => {
    expect(setupLine(null)).toBeNull();
    expect(liveResearchState(undefined).setupNeeded).toBe(false);
  });

  it("names run providers in words", () => {
    expect(providerName("claude")).toBe("Claude web search");
    expect(providerName("fixture")).toBe("Fixture corpus (test data)");
    expect(providerName(null)).toBe("—");
  });
});

describe("Settings → Providers rows", () => {
  it("configured: Live research · Claude web search · model, Configured, ANTHROPIC_MODEL overrides it", () => {
    const [research, apollo, geo] = providerRows(status());
    expect(research).toMatchObject({ name: "Live research", value: "Claude web search · claude-opus-5-5", stateLabel: "Configured", action: null, error: null });
    expect(research.notes.join(" ")).toContain("Model in use: claude-opus-5-5. ANTHROPIC_MODEL in .env.local overrides it.");
    expect(apollo).toMatchObject({ name: "Contact lookup (optional)", value: "Apollo — add APOLLO_API_KEY", stateLabel: "Optional" });
    expect(geo.state).toBe("optional");
  });

  it("missing key: Setup needed with the exact action", () => {
    const [research] = providerRows(MISSING);
    expect(research).toMatchObject({ stateLabel: "Setup needed", action: "Add ANTHROPIC_API_KEY to .env.local, then restart the app." });
  });

  it("setup error: Setup needed with the message and its date", () => {
    const [research] = providerRows(SEARCH_OFF);
    expect(research.stateLabel).toBe("Setup needed");
    expect(research.error).toBe(
      "Web search is turned off for this Anthropic organization — an admin can enable it in the Claude Console (Settings → Capabilities) · Nov 17",
    );
  });

  it("Apollo configured reads Configured", () => {
    const [, apollo] = providerRows(status({}, { apollo: { configured: true } }));
    expect(apollo).toMatchObject({ value: "Apollo", stateLabel: "Configured" });
  });

  it("renders the rows with env vars as code and no key values", () => {
    const render = tsxRenderer("src/components/settings/ProvidersPanel.tsx");
    const html = render("ProvidersList", { status: MISSING });
    const t = text(html);
    expect(t).toContain("Live research Claude web search Setup needed Add ANTHROPIC_API_KEY to .env.local , then restart the app.");
    expect(t).toContain("Contact lookup (optional) Apollo — add APOLLO_API_KEY Optional");
    expect(html).toMatch(/<span class="[^"]*envVar[^"]*">ANTHROPIC_API_KEY<\/span>/);
    expect(t).not.toMatch(/brave/i);

    const err = text(render("ProvidersList", { status: REJECTED }));
    expect(err).toContain("Live research Claude web search · claude-opus-5-5 Setup needed");
    expect(err).toContain("Anthropic rejected ANTHROPIC_API_KEY — check the key in .env.local · Nov 18");

    const ok = text(render("ProvidersList", { status: status() }));
    expect(ok).toContain("Live research Claude web search · claude-opus-5-5 Configured");
    expect(ok).toContain("Model in use: claude-opus-5-5. ANTHROPIC_MODEL in .env.local overrides it.");
  });
});

describe("result counts", () => {
  it("0 matches only after a successful search", () => {
    expect(resultCountText("succeeded", 0)).toBe("0 matches");
    expect(resultCountText("succeeded", 1)).toBe("1 match");
    for (const st of ["pending", "partial", "failed"] as const) expect(resultCountText(st, 0)).toBeNull();
    expect(emptyResultsText("succeeded")).toBe("0 matches");
    for (const st of ["pending", "partial", "failed"]) expect(emptyResultsText(st)).not.toMatch(/\b0\b/);
  });

  it("saved matches while live search waits; partial results after an interruption", () => {
    expect(resultCountText("partial", 2)).toBe("2 saved matches");
    expect(resultCountText("pending", 1)).toBe("1 saved match");
    expect(resultCountText("failed", 3)).toBe("3 matches so far");
    expect(resultCountText("succeeded", 2, "saved")).toBe("2 saved matches");
  });
});

/* ------------------------------------------------------------------ */
/* Citations                                                           */
/* ------------------------------------------------------------------ */

function source(over: Partial<SourceView> = {}): SourceView {
  return {
    id: "src_1",
    url: "https://www.estuarykitting.example/contact",
    title: "Contact — Estuary Kitting",
    domain: "estuarykitting.example",
    provider: "claude",
    provenance: "live",
    publishedAt: null,
    retrievedAt: "2026-11-18T17:00:00.000Z",
    ...over,
  };
}

const QUOTE = 'Visit our Alameda facility at 2100 Clement Ave <script>alert("x")</script>';

function result(over: Partial<SearchResultView> = {}): SearchResultView {
  return {
    id: "res_1",
    rank: 1,
    facility: {
      id: "fac_9",
      name: "Estuary Kitting Co. — Alameda site",
      operatorName: "Harbor Pack Holdings",
      brandName: null,
      addressLine: "2100 Clement Ave",
      city: "Alameda",
      state: "CA",
      zip: "94501",
      facilityType: "co_packer",
      territoryStatus: "inside",
      provenance: "live",
      isDemo: false,
      crmStatus: "unknown",
      accountOwner: null,
      dnc: false,
      leadStatus: "new",
      bestPhone: { id: "ph_1", e164: "+15105550199", display: "(510) 555-0199", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
      callable: true,
    },
    matchKind: "workflow_comparison",
    matchReason: "Packs snack assortments into shipping cases, like World Pantry's variety packs.",
    sharedWorkflow: "Variety-pack kitting",
    referenceOrgName: "World Pantry",
    referenceBriefId: "brf_2",
    evidence: [],
    unconfirmed: ["palletizing"],
    nextAction: null,
    provenance: "live",
    alsoIn: [],
    campaignIds: [],
    addressClaim: { text: "2100 Clement Ave, Alameda, CA 94501", status: "published", quote: QUOTE, source: source() },
    whatHappens: {
      text: "Kitting and case packing of snack assortments",
      status: "published",
      quote: "We kit and case pack snack assortments",
      source: source({ id: "src_2", url: "https://estuarykitting.example/services", domain: null, title: "Services", publishedAt: "2026-03-02" }),
    },
    askFor: "Operations manager",
    openingQuestion: "How are the variety packs packed into shipping cases today?",
    ...over,
  };
}

describe("match field helpers", () => {
  it("address and what-happens claims keep their source; no address evidence falls back unverified", () => {
    const r = result();
    expect(addressField(r)).toMatchObject({ text: "2100 Clement Ave, Alameda, CA 94501", verified: true, source: { domain: "estuarykitting.example" } });
    expect(whatHappensField(r)).toMatchObject({ text: "Kitting and case packing of snack assortments", verified: true });
    const fallback = addressField(result({ addressClaim: null }));
    expect(fallback).toMatchObject({ text: "2100 Clement Ave, Alameda, CA", verified: false, source: null });
    expect(addressField(result({ addressClaim: null, facility: { ...result().facility, addressLine: null, city: null, state: null } }))).toBeNull();
    expect(whatHappensField(result({ whatHappens: null }))).toBeNull();
    expect(whatHappensField(result({ whatHappens: { text: "Kitting", status: "hypothesis", quote: null, source: null } }))?.verified).toBe(false);
  });

  it("ask-for and opening question are trimmed, never invented", () => {
    expect(askForText(result({ askFor: "  Plant manager " }))).toBe("Plant manager");
    expect(askForText(result({ askFor: null }))).toBeNull();
    expect(openingQuestionText(result({ openingQuestion: " Who owns\n case packing? " }))).toBe("Who owns case packing?");
  });

  it("source domain, retrieval date and a plain-text tooltip with the quote", () => {
    expect(sourceDomain(source())).toBe("estuarykitting.example");
    expect(sourceDomain(source({ domain: null, url: "https://www.example.org/a" }))).toBe("example.org");
    expect(claimDate(source({ publishedAt: "2026-03-02" }))).toBe("2026-11-18T17:00:00.000Z");
    const tip = sourceTooltip(source({ publishedAt: "2026-03-02" }), "We kit  snack\nassortments");
    // Deliberate change (wave 2 P2): dates in the evidence-chip words, each with its year — the page's own date
    // ("Dated"), then the retrieval date.
    expect(tip.split("\n")).toEqual(["“We kit snack assortments”", "Contact — Estuary Kitting", "Dated Mar 2, 2026", "Retrieved Nov 18, 2026"]);
  });

  it("brief lines resolve their evidence ids to one source per URL", () => {
    const e1: EvidenceView = { id: "e1", field: "process", claim: "Bakes crackers", value: null, status: "published", quote: "We bake crackers", observedAt: "2026-11-18", retrievedAt: null, provenance: "live", source: source() };
    const e2: EvidenceView = { ...e1, id: "e2" };
    const e3: EvidenceView = { ...e1, id: "e3", source: null };
    const byId = new Map([e1, e2, e3].map((e) => [e.id, e] as const));
    expect(citedSources(["e1", "e2", "e3", "missing"], byId)).toEqual([{ source: e1.source, quote: "We bake crackers", retrievedAt: null }]);
    const addr: EvidenceView = { ...e1, id: "a1", field: "address", claim: "Street address", value: "1080 Hames Way, Reno, NV" };
    expect(addressEvidence("1080 Hames Way, Reno, NV 89502", [e1, addr])?.id).toBe("a1");
    expect(addressEvidence("1080 Hames Way", [e1])).toBeNull();
  });

  // A saved-corpus page re-read live: the source row keeps its first retrieval date (Nov 18, saved) while the new
  // live quote was read Nov 19. The claim must show the date its own quote was retrieved.
  const TODAY = "2026-11-19T17:00:00.000Z";
  const SAVED_SRC = source({ provenance: "saved", retrievedAt: "2026-11-18T17:00:00.000Z" });

  it("claim dates prefer the evidence's own retrieval date, falling back to the source's", () => {
    expect(claimDate(SAVED_SRC, TODAY)).toBe(TODAY);
    expect(claimDate(SAVED_SRC, null)).toBe("2026-11-18T17:00:00.000Z");
    expect(claimDate(SAVED_SRC)).toBe("2026-11-18T17:00:00.000Z");
    expect(claimDate(source({ retrievedAt: "", publishedAt: "2026-03-02" }), null)).toBe("2026-03-02");
    // The date beside a claim's source link names its kind and carries its year, whatever the current year.
    expect(shortClaimDate(SAVED_SRC, TODAY)).toBe("Retrieved Nov 19, 2026");
    expect(shortClaimDate(SAVED_SRC)).toBe("Retrieved Nov 18, 2026");
    expect(shortClaimDate(source({ retrievedAt: "", publishedAt: "2022-09-20" }), null)).toBe("Dated Sep 20, 2022");
    expect(shortClaimDate(source({ retrievedAt: "", publishedAt: null }), null)).toBeNull();
    // No page date: the tooltip says so; the retrieval date is never presented as the page's date.
    expect(sourceTooltip(SAVED_SRC, null, TODAY).split("\n")).toEqual(["Contact — Estuary Kitting", "Page date unknown", "Retrieved Nov 19, 2026"]);
    expect(sourceTooltip(SAVED_SRC, null, null).split("\n")).toEqual(["Contact — Estuary Kitting", "Page date unknown", "Retrieved Nov 18, 2026"]);
  });

  it("brief lines carry each evidence row's own retrieval date", () => {
    const live: EvidenceView = {
      id: "e_live",
      field: "process",
      claim: "Kits snack assortments",
      value: null,
      status: "published",
      quote: "We kit snack assortments",
      observedAt: "2026-11-19",
      retrievedAt: TODAY,
      provenance: "live",
      source: SAVED_SRC,
    };
    expect(citedSources(["e_live"], new Map([["e_live", live]]))).toEqual([{ source: SAVED_SRC, quote: "We kit snack assortments", retrievedAt: TODAY }]);
  });

  it("result claims take the retrieval date of the evidence row that states them (same URL and exact quote)", () => {
    const quote = "We kit and case pack snack assortments";
    const r = result({
      whatHappens: { text: "Kitting and case packing", status: "published", quote, source: SAVED_SRC },
      evidence: [
        { id: "ev_saved", field: "process", claim: "Kitting", value: "kitting", status: "published", quote, observedAt: "2026-11-18", retrievedAt: null, provenance: "saved", source: SAVED_SRC },
        { id: "ev_live", field: "process", claim: "Kitting", value: "kitting", status: "published", quote, observedAt: "2026-11-19", retrievedAt: TODAY, provenance: "live", source: SAVED_SRC },
        { id: "ev_other", field: "process", claim: "Bakes", value: "baking", status: "published", quote: "We bake", observedAt: "2026-11-20", retrievedAt: "2026-11-20T17:00:00.000Z", provenance: "live", source: SAVED_SRC },
        { id: "ev_elsewhere", field: "process", claim: "Kitting", value: "kitting", status: "published", quote, observedAt: "2026-11-21", retrievedAt: "2026-11-21T17:00:00.000Z", provenance: "live", source: source({ url: "https://other.example/kitting" }) },
      ],
    });
    // The live row with the same URL and quote wins over the saved row (null); a different quote on the same page, or
    // the same quote on another page, never lends its date.
    expect(whatHappensField(r)?.retrievedAt).toBe(TODAY);
    expect(whatHappensField({ ...r, evidence: [r.evidence[0], r.evidence[2], r.evidence[3]] })?.retrievedAt).toBeNull();
    // A claim that carries its own date uses it; one with no evidence falls back to the source's date (null here).
    const own = { ...r.whatHappens!, retrievedAt: "2026-11-21T17:00:00.000Z" };
    expect(whatHappensField({ whatHappens: own })?.retrievedAt).toBe("2026-11-21T17:00:00.000Z");
    expect(addressField(result())?.retrievedAt).toBeNull();
    expect(addressField(result({ addressClaim: null }))?.retrievedAt).toBeNull();
  });
});

describe("ResultRow markup", () => {
  const render = (r: SearchResultView) =>
    tsxRenderer("src/components/research/SavedSearchView.tsx")("ResultRow", {
      r,
      selected: false,
      isLast: false,
      onToggle: () => {},
      onOpen: () => {},
      onRemember: () => {},
      dateFallback: null,
    });

  // Deliberate change (audit §2 East Bay Matches): the collapsed row reads facility → why it fits → route and next
  // step; the exact address, what happens there (each with its source), the full reason and the opening question
  // follow behind Details, still in the markup. Pilot pass (UI-RESEARCH's handoff, decision 8): the place line is the
  // city; the route reads as a routing line ("Ask for the operations manager"); the disclosure is "Evidence & details".
  it("shows the fields the rep needs, in order, with a clickable source + date beside each factual claim", () => {
    const html = render(result());
    const t = text(html);
    const order = [
      "Estuary Kitting Co. — Alameda site",
      "Alameda, CA",
      "Variety-pack kitting — Packs snack assortments into shipping cases",
      "Workflow comparison",
      "(510) 555-0199",
      "Ask for the operations manager",
      "Evidence & details",
      "Harbor Pack Holdings",
      "2100 Clement Ave, Alameda, CA 94501",
      "estuarykitting.example · Retrieved Nov 18, 2026",
      "Kitting and case packing of snack assortments",
      "estuarykitting.example · Retrieved Nov 18, 2026",
      "Variety-pack kitting — Packs snack assortments into shipping cases",
      "“How are the variety packs packed into shipping cases today?”",
    ];
    let at = 0;
    for (const piece of order) {
      const i = t.indexOf(piece, at);
      expect(i, piece).toBeGreaterThanOrEqual(at);
      at = i + piece.length;
    }
    expect(html).toContain('href="https://www.estuarykitting.example/contact" target="_blank" rel="noopener noreferrer nofollow"');
    expect(html).toContain('href="https://estuarykitting.example/services"');
    expect(html).toContain('aria-label="Select Estuary Kitting Co. — Alameda site"');
    // Details is a real disclosure: collapsed by default, controlling the panel that holds the sources.
    expect(html).toMatch(/<button type="button"[^>]*aria-expanded="false" aria-controls="([^"]+)"[^>]*>.*?Evidence &amp; details/s);
    const id = /aria-controls="([^"]+)"/.exec(html)![1];
    expect(html).toMatch(new RegExp(`<div id="${id}"[^>]*hidden=""`));
  });

  it("opens the record from the facility name only (with the search it came from); no row-level link", () => {
    const html = tsxRenderer("src/components/research/SavedSearchView.tsx")("ResultRow", {
      r: result(),
      selected: false,
      isLast: false,
      onToggle: () => {},
      onRemember: () => {},
      dateFallback: null,
      searchId: "ss_1",
    });
    expect(html).toContain('href="/facilities/fac_9?from=search%3Ass_1"');
    expect(html).not.toMatch(/<li[^>]*(onclick|role="link"|tabindex)/i);
  });

  it("renders quotes as escaped text in the tooltip, never as HTML", () => {
    const html = render(result());
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toMatch(/title="“Visit our Alameda facility at 2100 Clement Ave &lt;script&gt;/);
  });

  // Decision 10 / V10: a real value without evidence stays plain and amber "Unverified" follows it; the visible "?" is
  // only for a blank field ("What happens there ?").
  it("marks an address without evidence with amber Unverified words and leaves missing fields as ?", () => {
    const html = render(result({ addressClaim: null, whatHappens: null, askFor: null, openingQuestion: null }));
    const t = text(html);
    expect(t).toContain(`2100 Clement Ave, Alameda, CA ${UNVERIFIED}`);
    expect(html).toMatch(new RegExp(`2100 Clement Ave, Alameda, CA</span>\\s*(?:<!-- -->)?\\s*<span class="uncertain"[^>]*><svg[^]*?</svg><span>${UNVERIFIED}</span></span>`));
    expect(t).not.toMatch(/Clement Ave, Alameda, CA \?/);
    expect(t).not.toContain("(unverified)");
    expect(html).not.toMatch(/aria-hidden="true"> ?\?</);
    expect(t).toContain("What happens there ?");
    // Without a route type or an ask-for the routing line is absent (UI-RESEARCH, decision 6); never a bare "Ask for".
    expect(t).not.toMatch(/Ask for/);
    expect(t).not.toMatch(/Opening question/);
  });

  it("dates a live claim by its own retrieval, not by the saved source row it re-read", () => {
    const quote = "We kit and case pack snack assortments";
    const savedSrc = source({ id: "src_2", url: "https://estuarykitting.example/services", provenance: "saved", retrievedAt: "2026-11-18T17:00:00.000Z" });
    const r = result({
      addressClaim: null,
      whatHappens: { text: "Kitting and case packing of snack assortments", status: "published", quote, source: savedSrc },
      evidence: [
        { id: "ev_live", field: "process", claim: "Kitting", value: "kitting", status: "published", quote, observedAt: "2026-11-19", retrievedAt: "2026-11-19T17:00:00.000Z", provenance: "live", source: savedSrc },
      ],
    });
    const html = render(r);
    const t = text(html);
    // The date beside a claim says its kind and carries its year (wave 2 P1/P2).
    expect(t).toContain("estuarykitting.example · Retrieved Nov 19, 2026");
    expect(t).not.toContain("Nov 18");
    expect(html).toContain("Retrieved Nov 19, 2026");
  });

  it("keeps fixture rows labeled as test data", () => {
    const fx = result({ provenance: "fixture", facility: { ...result().facility, provenance: "fixture" } });
    expect(text(render(fx))).toContain("Fixture");
  });
});

describe("BriefBody citations", () => {
  const ev = (id: string, field: string, over: Partial<EvidenceView> = {}): EvidenceView => ({
    id,
    field,
    claim: "claim",
    value: null,
    status: "published",
    quote: "Our Reno plant bakes and packs crackers",
    observedAt: "2026-07-31",
    retrievedAt: null,
    provenance: "saved",
    source: source({ id: `s_${id}`, url: `https://marysgonecrackers.example/${id}`, domain: "marysgonecrackers.example", retrievedAt: "2026-07-31T17:00:00.000Z", provenance: "saved" }),
    ...over,
  });
  const content: Partial<BriefContent> = {
    site: {
      facilityId: null,
      whatHappensHere: { text: "Production plant — crackers", status: "published", evidenceIds: ["e_what"] },
      facilityType: "production_plant",
      address: "1080 Hames Way, Reno, NV",
      territoryLabel: "",
    },
    companies: {
      brand: { orgId: null, name: "Mary’s Gone Crackers" },
      operator: { orgId: null, name: null },
      parent: { orgId: null, name: null },
      relationshipNotes: [{ text: "Brand of the operator", status: "published", evidenceIds: [] }],
    },
  };
  const brief = {
    id: "brf_1",
    runId: null,
    query: "Mary's Gone Crackers",
    orgName: "Mary’s Gone Crackers",
    facilityId: null,
    facilityName: null,
    city: "Reno",
    state: "NV",
    territoryStatus: "outside",
    status: "ready",
    provenance: "saved",
    asOf: "2026-07-31",
    headline: "",
    updatedAt: "2026-07-31T00:00:00Z",
    content: content as BriefContent,
    candidates: [],
    evidence: [ev("e_what", "facility_type"), ev("e_addr", "address", { value: "1080 Hames Way, Reno, NV" })],
    run: null,
    derivedSearches: [{ id: "ss_1", name: "East Bay plants like Mary’s", resultCount: 0, status: "failed" }],
  } as unknown as BriefView;
  const props = {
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
  };
  const html = tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", props);

  // The site line and address sit in the brief's call prep (inside "Contact the reference company" on a reference
  // brief). Pilot pass (UB6): each carries a short "Publisher · year" attribution (the document year; "undated") that
  // links to its exact excerpt; both date kinds are in its title. The original URL stays in the source index.
  const sitePanel = (h: string) => {
    const start = h.indexOf('id="call-prep"');
    expect(start).toBeGreaterThan(-1);
    return h.slice(start, h.indexOf("</section>", start));
  };
  const attribution = (h: string, id: string) => {
    const m = new RegExp(`<a [^>]*href="#ex-${id}"[^>]*>([^<]*)</a>`).exec(h);
    expect(m, id).not.toBeNull();
    return { tag: m![0], text: m![1] };
  };

  it("puts a short attribution to the exact excerpt beside the site line and the address; the original URL stays in the evidence", () => {
    expect(html).toContain('href="https://marysgonecrackers.example/e_what"');
    expect(html).toContain('href="https://marysgonecrackers.example/e_addr"');
    const site = sitePanel(html);
    for (const id of ["e_what", "e_addr"]) {
      const a = attribution(site, id);
      expect(a.text).toBe("Estuary Kitting · undated");
      expect(a.tag).toContain('data-field="claim-attribution"');
      expect(a.tag).toMatch(/title="[^"]*Page date unknown · Retrieved Jul 31, 2026"/);
    }
    expect(text(site)).toMatch(/Production plant — crackers (?:Published )?Estuary Kitting · undated/);
    expect(text(site)).toMatch(/1080 Hames Way, Reno, NV Estuary Kitting · undated/);
  });

  it("dates the site line, the address and the sources list by each claim's own retrieval when a saved page was re-read live", () => {
    const TODAY = "2026-11-19T17:00:00.000Z";
    const reread = {
      ...brief,
      evidence: [
        ev("e_what", "facility_type", { retrievedAt: TODAY, provenance: "live" }),
        ev("e_addr", "address", { value: "1080 Hames Way, Reno, NV", retrievedAt: TODAY, provenance: "live" }),
      ],
    } as BriefView;
    const out = tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", { ...props, brief: reread });
    const site = sitePanel(out);
    for (const id of ["e_what", "e_addr"]) expect(attribution(site, id).tag).toMatch(/title="[^"]*Retrieved Nov 19, 2026"/);
    expect(site).not.toContain("Jul 31");
    // Sources list (claim-level evidence): the evidence's own date, not the source row's first retrieval.
    const sources = (h: string) => text(h.slice(Math.max(0, h.indexOf('aria-labelledby="sec-evidence"'))));
    expect(sources(out)).toContain("Nov 19");
    expect(sources(out)).not.toContain("Jul 31");
    // Saved evidence (no date of its own) keeps the source's original date.
    expect(sources(html)).toContain("Jul 31");
  });

  it("says when a published line has no saved source link", () => {
    expect(text(html)).toContain("Brand of the operator Published No source link saved");
  });

  it("never shows 0 matches for a derived search that failed: Local matches says it failed and links to it", () => {
    const start = html.indexOf('id="local-matches"');
    const matches = text(html.slice(start, html.indexOf("</section>", start)));
    expect(matches).toContain("East Bay plants like Mary’s Search failed Open search");
    expect(matches).not.toMatch(/\b0 match/);
  });

  it("shows the setup line as a link to Settings when the run waits on setup", () => {
    const pending = tsxRenderer("src/components/research/BriefView.tsx")("BriefBody", {
      ...props,
      brief: { ...brief, run: { id: "run_1", status: "pending", statusReason: "Live research needs ANTHROPIC_API_KEY (Claude web search)", queries: [], attemptCount: 1, mode: null, provider: null, finishedAt: null, canRetry: true } },
      searchConfigured: false,
      setupLine: "Live research: Setup needed — Add ANTHROPIC_API_KEY to .env.local, then restart the app",
    });
    expect(pending).toMatch(/<a [^>]*href="\/settings"[^>]*>.*Live research: Setup needed — Add ANTHROPIC_API_KEY to \.env\.local, then restart the app<\/a>/s);
  });
});

describe("no Brave wording left in the UI", () => {
  const dirs = ["src/components", "src/app/research", "src/app/settings", "src/app/facilities"];
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(e.name)) files.push(p);
    }
  };
  for (const d of dirs) walk(path.join(ROOT, d));

  it("has no Brave provider strings", () => {
    expect(files.length).toBeGreaterThan(20);
    const hits = files.filter((f) => /brave/i.test(readText(f))).map((f) => path.relative(ROOT, f));
    expect(hits).toEqual([]);
  });
});
