/**
 * The operating guide's worked examples are factual: each quoted line and label comes out of the saved public records
 * (src/lib/saved/corpus.json) exactly as the app shows them, and the Quick start's first step adapts on the same
 * workspace: fresh (bootstrap only) vs launched (the first batch run without a live research key, so saved research
 * is shown). Temp database only; no network, no ./data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { batchView } from "@/lib/batch/views";
import { providerStatusFor } from "@/lib/batch/setupStatus";
import { awaitBatchIdle, launchBatch } from "@/lib/batch/runner";
import { getBriefView, listBriefs } from "@/lib/research/company";
import { getSavedSearchView, listSavedSearches } from "@/lib/research/discovery";
import { getFacilityDetail } from "@/lib/calls/facility";
import { resetProviderCache } from "@/lib/research/providers";
import type { BriefView } from "@/lib/api-types";
import { evidenceDates, ROUTE_TYPE_HELP, territoryText } from "@/lib/client/vocabulary";
import { callPrepFact, callPrepOpener, callPrepUnknown, isSiteVerified, normalizeBriefContent } from "@/components/research/briefContent";
import { buildRows } from "@/components/research/batchRows";
import { facilityNextAction, reviewState } from "@/components/facility/facilityModel";
import { addResultLine, addedMessage } from "@/components/campaigns/messages";
import { ratioText } from "@/components/calls/metricsFormat";
import { GUIDE_CHAPTERS, chapterTexts, guideText } from "@/components/workflow/guide";
import { firstStep, researchState, type ResearchState } from "@/components/workflow/researchState";
import { WORKFLOW_STEPS, instructionText } from "@/components/workflow/steps";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const ENV_KEYS = ["ANTHROPIC_API_KEY", "SEARCH_PROVIDER", "APOLLO_API_KEY", "ANTHROPIC_BASE_URL"] as const;

let db: DB;
let file: string;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
let freshState: ResearchState;
let launchedState: ResearchState;

function readState(): ResearchState {
  return researchState({ batch: batchView(db), briefs: listBriefs(db), searches: listSavedSearches(db), providers: providerStatusFor(db), now: NOW });
}

/** Every quotation in a chapter. */
function quotes(id: string): string[] {
  const ch = GUIDE_CHAPTERS.find((c) => c.id === id)!;
  return chapterTexts(ch).flatMap((p) => (typeof p === "object" && "quote" in p ? [p.quote] : []));
}

function briefFor(org: string): BriefView {
  const b = listBriefs(db).find((x) => x.orgName === org);
  expect(b, org).toBeTruthy();
  return getBriefView(db, b!.id)!;
}

beforeAll(async () => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  resetProviderCache();
  file = path.join(os.tmpdir(), `sdr-workflow-${crypto.randomUUID()}.sqlite`);
  db = openDb(file);
  ensureWorkspace(db);
  freshState = readState();
  launchBatch(db, NOW);
  await awaitBatchIdle(db);
  launchedState = readState();
});

afterAll(() => {
  db?.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetProviderCache();
});

describe("Quick start step 1 on a real workspace", () => {
  it("fresh workspace: Run the research, as DESIGN.md writes it", () => {
    expect(freshState.phase).toBe("fresh");
    expect(firstStep(freshState)).toBe(WORKFLOW_STEPS[0]);
    expect(instructionText(firstStep(freshState).instruction)).toContain("Run first research batch");
  });

  it("completed batch (saved research, live research not set up): Reopen the research with the labels on screen", () => {
    expect(launchedState.phase).toBe("ready");
    expect(launchedState.setupNeeded).toBe(true);
    const step = firstStep(launchedState);
    expect(step.title).toBe("1. Reopen the research");
    const text = instructionText(step.instruction);
    expect(text).not.toContain("Run first research batch");
    expect(text).toMatch(/^Open Research\. Under Reference companies, choose Saved brief · Nov 18, 2026 beside Mary.s Gone Crackers to read its brief, then 2 saved matches for its East Bay matches\./);
    expect(step.links[1].href).toMatch(/^\/research\/briefs\/brief_/);
    // The labels it names are the ones the Research tab computes for that row.
    const rows = buildRows(batchView(db), {
      launched: true,
      searchConfigured: false,
      setupNeeded: true,
      briefs: new Map(listBriefs(db).map((b) => [b.id, b])),
      searches: new Map(listSavedSearches(db).map((x) => [x.id, x])),
      now: NOW,
    });
    expect(rows[0].brief.saved?.label).toBe("Saved brief · Nov 18, 2026");
    expect(rows[0].matches.label).toBe("2 saved matches");
  });
});

describe("chapter 1 worked decision (a workspace without a live research key)", () => {
  it("World Pantry shows Setup needed with its saved brief, and Saved records searched for its matches; Mary’s shows 2 saved matches", () => {
    const rows = buildRows(batchView(db), {
      launched: true,
      searchConfigured: false,
      setupNeeded: true,
      briefs: new Map(listBriefs(db).map((b) => [b.id, b])),
      searches: new Map(listSavedSearches(db).map((x) => [x.id, x])),
      now: NOW,
    });
    const wp = rows.find((r) => r.name === "World Pantry")!;
    expect(wp.brief.label).toBe("Setup needed");
    expect(wp.brief.saved?.label).toMatch(/^Saved brief · /);
    expect(wp.matches.label).toBe("Setup needed");
    expect(wp.matches.saved?.label).toBe("Saved records searched");
    expect(rows[0].matches.label).toBe("2 saved matches");
    expect(guideText(GUIDE_CHAPTERS[0].examples[0].parts)).toMatch(/Setup needed[\s\S]*Saved brief · date[\s\S]*Saved records searched[\s\S]*2 saved matches/);
  });
});

describe("chapter 2 · World Pantry’s Newark brief, as the app shows it", () => {
  it("every quoted line is on the brief", () => {
    const b = briefFor("World Pantry");
    const c = normalizeBriefContent(b.content);
    const byId = new Map(b.evidence.map((e) => [e.id, e] as const));
    const fact = callPrepFact(c, byId)!;
    const siteVerified = isSiteVerified(c, null);
    const opener = callPrepOpener(c, { siteVerified, routeType: c.whoKnowsTheWork.bestRoute?.routeType ?? null })!;
    // Each quotation, found by what it is (not by its position in the chapter).
    const qs = quotes("read-a-brief");
    const find = (re: RegExp) => {
      const hit = qs.find((x) => re.test(x));
      expect(hit, String(re)).toBeTruthy();
      return hit!;
    };
    expect(b.facilityName).toBe(find(/^World Pantry — /));
    expect(fact.cited.text).toContain(find(/F\.O\.B\. ship points/));
    expect(b.evidence.some((e) => e.quote === find(/Union City/))).toBe(true);
    expect(callPrepUnknown(c)).toBe(find(/^Site unconfirmed/));
    expect(qs).toContain(ROUTE_TYPE_HELP.corporate_office);
    expect(siteVerified).toBe(false);
    expect(opener).toEqual({ label: "Verify first", text: find(/^Does your team operate a site/), kind: "verify" });
    // Every quotation in the chapter is accounted for: nothing quoted that the brief does not show.
    expect(qs).toHaveLength(6);
  });

  it("the World Pantry worked decision matches its local search: no eligible matches in the saved records", () => {
    const b = briefFor("World Pantry");
    const local = b.derivedSearches[0];
    expect(local?.name).toBe("East Bay fulfillment & co-packing");
    // Eligible and held-for-review both 0 (before the credibility review counts it, the raw count is 0 too).
    expect(local.eligibleCount ?? local.resultCount).toBe(0);
    expect(local.reviewCount ?? 0).toBe(0);
    const ex = guideText(GUIDE_CHAPTERS[1].examples[0].parts);
    expect(ex).toContain(`World Pantry’s local search, ${local.name}, found no eligible facilities`);
    expect(ex).toMatch(/Choose Verify the site/);
    expect(ex).toMatch(/Find similar plants/);
  });

  it("the labels the chapter names hold for this brief", () => {
    const b = briefFor("World Pantry");
    const c = normalizeBriefContent(b.content);
    expect(b.territoryStatus).toBe("outside");
    expect(territoryText(b.territoryStatus!)).toBe("Outside territory");
    expect(c.site.address).toBeNull(); // "Street address not found"
    expect(c.site.facilityType).toBe("unconfirmed"); // "Unconfirmed site"
    expect(c.whoKnowsTheWork.bestRoute?.routeType).toBe("corporate_office");
    expect(c.whoKnowsTheWork.bestRoute?.summary).toMatch(/^Corporate office /);
    expect(c.companies.operator.name).toBe("World Pantry");
    // Its local search exists: View East Bay matches; the site is unverified: Verify the site.
    expect(b.derivedSearches.length).toBeGreaterThan(0);
    // The kitting question waits under Scripts → Follow-ups.
    expect(c.talkTrack.followUps[0]).toMatch(/assortment runs for several customers/);
    expect(c.talkTrack.switchboardOpener).toMatch(/Does your team operate a site there/);
    // The Union City address is a separate record, never the Newark site.
    const union = db.prepare(`SELECT name, city FROM facilities WHERE city = 'Union City'`).get() as { name: string; city: string } | undefined;
    expect(union?.name).toBe("WorldPantry.com returns center — Union City, CA");
  });
});

describe("chapter 3 · East Bay snack & bakery plants (from Mary’s Gone Crackers)", () => {
  it("Firebrand is a company peer with the quoted reason; TCHO is a product comparison", () => {
    const s = listSavedSearches(db).find((x) => x.name === "East Bay snack & bakery plants")!;
    expect(s).toBeTruthy();
    const v = getSavedSearchView(db, s.id)!;
    const firebrand = v.results.find((r) => r.facility.name.startsWith("Firebrand"))!;
    const tcho = v.results.find((r) => r.facility.name.startsWith("TCHO"))!;
    expect(firebrand.matchKind).toBe("company_peer");
    expect(tcho.matchKind).toBe("product_comparison");
    expect(quotes("evaluate-matches")).toContain(firebrand.shortReason);
  });
});

describe("chapter 4 · Firebrand Artisan Breads, Alameda Point bakery", () => {
  it("in territory at Alameda Point, a published company line, and a 2022 equipment list that reads Documented in 2022", () => {
    const row = db.prepare(`SELECT id FROM facilities WHERE name LIKE 'Firebrand%'`).get() as { id: string };
    const d = getFacilityDetail(db, row.id, NOW);
    expect(territoryText(d.facility.territoryStatus, d.facility.territory?.zone ?? null)).toBe("In territory · Alameda Point");
    const route = d.routes.find((r) => r.routeType === "company_line");
    expect(route?.basis ?? "published").toBe("published");
    expect(quotes("use-a-facility-record")).toContain(ROUTE_TYPE_HELP.company_line);
    const equipment = d.evidence.find((e) => /flow wrapper/i.test(e.claim));
    expect(equipment, "the 2022 equipment claim").toBeTruthy();
    expect(evidenceDates({ publishedAt: equipment!.source?.publishedAt, retrievedAt: equipment!.retrievedAt, field: equipment!.field, now: NOW }).source).toBe("Documented in 2022");
    expect(facilityNextAction(d).text).toMatch(/^Call the company line and ask to be routed to the Alameda site/);
    expect(reviewState(d).status).toBe("eligible");
  });
});

describe("sample-data lines match the product's own wording", () => {
  it("chapter 5: the add result line", () => {
    const line = addResultLine({ added: 1, alreadyPresent: 1, held: [], campaign: { name: "Example East Bay calls" } });
    expect(quotes("build-a-campaign")).toContain(line);
  });

  it("chapter 5: every form the add result takes when nothing new was added is quoted as the product writes it", () => {
    const qs = quotes("build-a-campaign");
    const campaign = { name: "<campaign>" };
    // A re-add of several sites, of one site, and an add where everything was held for review.
    expect(qs).toContain(addResultLine({ added: 0, alreadyPresent: 2, held: [], campaign }).replace("2", "N"));
    expect(qs).toContain(addResultLine({ added: 0, alreadyPresent: 1, held: [], campaign }));
    expect(addResultLine({ added: 0, alreadyPresent: 0, held: [{ facilityId: "f", name: "x", reason: "r" }], campaign })).toBe("None added to <campaign> · 1 held for review");
    expect(qs).toContain(addedMessage({ added: 0, alreadyPresent: 0, campaign }));
  });

  it("chapter 8: the denominator in words", () => {
    expect(quotes("metrics-and-setup")).toContain(ratioText({ count: 12, denominator: 40, label: "of completed attempts" }));
  });
});
