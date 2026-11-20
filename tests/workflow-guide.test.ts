/**
 * The SDR operating guide (src/components/workflow/guide.ts) is machine-checkable:
 *   - eight chapters with stable ids, titles and order, each with When to use it, steps and What success looks like;
 *   - every control the guide names exists in the source of the components that render its page (followed through the
 *     page's import graph from src/app/<route>/page.tsx, the guide's own modules excluded);
 *   - every internal link maps to an app route, and every anchor to an id on that page;
 *   - the contextual help links on the brief, matches and calls point at existing chapters;
 *   - each chapter covers what docs/audit spec §4 asks of it;
 *   - every bold label of the Quick start (steps.ts and the adapted step 1) is a registered control (UG5), and no
 *     label the pilot pass renamed is still printed (decision 11).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CONTROLS, GUIDE_CHAPTERS, chapterControls, chapterLinks, chapterSteps, chapterTexts, guideText, quickStartControl, type GuideControl, type GuidePage } from "@/components/workflow/guide";
import { WORKFLOW_STEPS } from "@/components/workflow/steps";
import { firstStep, type ResearchState } from "@/components/workflow/researchState";
import { HOW_TO_EVALUATE } from "@/lib/client/vocabulary";
import { GUIDE_CHAPTER_IDS, GUIDE_SUBSECTIONS, isChapterId, matchRoute } from "@/components/workflow/guideNav";

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const WORKFLOW_DIR = path.join(SRC, "components", "workflow") + path.sep;

/* ------------------------------------------------------------------ */
/* Import graph of a page                                              */
/* ------------------------------------------------------------------ */

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null; // node_modules
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (/\.(ts|tsx)$/.test(cand) && fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

/** Source text with Unix line endings (the checkout may use CRLF). */
function read(f: string): string {
  return fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
}

const graphCache = new Map<string, { files: string[]; text: string }>();

/** Every source file reachable from a page (or the root layout for "*"), and their text joined. */
function pageSource(page: GuidePage): { files: string[]; text: string } {
  const hit = graphCache.get(page);
  if (hit) return hit;
  const entry = page === "*" ? path.join(SRC, "app", "layout.tsx") : path.join(SRC, "app", ...page.split("/").filter(Boolean), "page.tsx");
  expect(fs.existsSync(entry), `${page} has a page file`).toBe(true);
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const text = read(f);
    for (const m of text.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g)) {
      if (/^import\s+type\b|^export\s+type\b/.test(m[0])) continue;
      const r = resolveImport(f, m[1]);
      // The guide's own modules carry every label; they must never vouch for a page.
      if (r && (page === "/workflow" || !r.startsWith(WORKFLOW_DIR) || r.endsWith("guideNav.ts"))) stack.push(r);
    }
  }
  const files = [...seen];
  const out = { files, text: files.map(read).join("\n/* ---- */\n") };
  graphCache.set(page, out);
  return out;
}

function allControls(): GuideControl[] {
  const out: GuideControl[] = [];
  const walk = (o: unknown) => {
    if (o && typeof o === "object") {
      if ("role" in o && "page" in o && "label" in o) out.push(o as GuideControl);
      else Object.values(o).forEach(walk);
    }
  };
  walk(CONTROLS);
  return out;
}

/* ------------------------------------------------------------------ */
/* Chapters                                                            */
/* ------------------------------------------------------------------ */

describe("operating guide chapters", () => {
  it("has exactly the eight chapters, in order, with stable ids and titles", () => {
    expect(GUIDE_CHAPTERS.map((c) => [c.n, c.id, c.title])).toEqual([
      [1, "run-research", "Run or reopen research"],
      [2, "read-a-brief", "Read a Company Brief"],
      [3, "evaluate-matches", "Evaluate matches"],
      [4, "use-a-facility-record", "Use a facility record"],
      [5, "build-a-campaign", "Build and resume a campaign"],
      [6, "call-and-log", "Call and log an outcome"],
      [7, "referrals-callbacks-meetings", "Handle referrals, callbacks, and meetings"],
      [8, "metrics-and-setup", "Read pilot metrics and manage setup"],
    ]);
    expect(GUIDE_CHAPTERS.map((c) => c.id)).toEqual([...GUIDE_CHAPTER_IDS]);
  });

  it("gives every chapter When to use it, short numbered steps that name controls, and What success looks like", () => {
    for (const ch of GUIDE_CHAPTERS) {
      expect(guideText(ch.whenToUse).length, ch.id).toBeGreaterThan(30);
      expect(guideText(ch.success).length, ch.id).toBeGreaterThan(30);
      for (const fresh of [true, false]) {
        const steps = chapterSteps(ch, fresh);
        expect(steps.length, ch.id).toBeGreaterThanOrEqual(3);
        expect(steps.length, ch.id).toBeLessThanOrEqual(9);
        for (const st of steps) expect(guideText(st.parts).length, ch.id).toBeLessThan(560);
      }
      expect(chapterControls(ch).length, ch.id).toBeGreaterThan(4);
    }
  });

  it("marks every example as saved records or sample data; sample data never names a real company from the saved records", () => {
    const corpus = JSON.parse(fs.readFileSync(path.join(SRC, "lib", "saved", "corpus.json"), "utf8")) as { organizations: { name: string }[] };
    const real = corpus.organizations.map((o) => o.name);
    expect(real).toContain("World Pantry");
    for (const ch of GUIDE_CHAPTERS) {
      for (const ex of ch.examples) {
        expect(["saved", "sample"]).toContain(ex.basis);
        const t = `${ex.title} ${guideText(ex.parts)}`;
        if (ex.basis === "sample") for (const name of real) expect(t, `${ch.id}: ${name}`).not.toContain(name);
        if (ex.basis === "saved") expect(real.some((name) => t.includes(name)), `${ch.id}: ${ex.title}`).toBe(true);
      }
    }
  });

  it("chapter 1 adapts its first step: Run first research batch when fresh, Open brief / View N eligible once launched", () => {
    const ch = GUIDE_CHAPTERS[0];
    const fresh = guideText(chapterSteps(ch, true)[0].parts);
    const launched = guideText(chapterSteps(ch, false)[0].parts);
    expect(fresh).toContain("choose Run first research batch");
    expect(launched).toContain("Run first research batch is gone");
    expect(launched).toMatch(/Open brief[\s\S]*View N eligible[\s\S]*N need review[\s\S]*Saved brief · date[\s\S]*N saved matches/);
    expect(chapterSteps(ch, true)).toHaveLength(chapterSteps(ch, false).length);
  });

  it("chapter 8 has a separate admin subsection with its own deep link", () => {
    const ch = GUIDE_CHAPTERS[7];
    expect(ch.sections?.map((s) => s.id)).toEqual(["admin-setup"]);
    expect(GUIDE_SUBSECTIONS["admin-setup"]).toBe(ch.id);
    const admin = guideText(ch.sections![0].steps.flatMap((s) => s.parts));
    expect(admin).toMatch(/Providers[\s\S]*Territory[\s\S]*CRM import/);
    expect(admin).toMatch(/Preview/);
    // The rep-facing part of chapter 8 is metrics only.
    expect(guideText(ch.steps.flatMap((s) => s.parts))).not.toMatch(/CRM import|Save territory/);
  });
});

/* ------------------------------------------------------------------ */
/* Spec §4 coverage, per chapter                                       */
/* ------------------------------------------------------------------ */

describe("each chapter covers what the spec asks of it", () => {
  const text = (id: string) => guideText(chapterTexts(GUIDE_CHAPTERS.find((c) => c.id === id)!));

  it("1 · named lookup vs local discovery, choosing a reference, run status, resuming, empty or failed runs", () => {
    const t = text("run-research");
    for (const s of ["Research a company", "Find similar plants", "Find plants", "Reference companies", "Queued", "Running", "View N eligible", "Review N held", "Research history", "Saved searches", "Setup needed", "Retry", "Why", "0 matches", "Edit this search", "Search name", "Run edited search", "Cancel edit", "outside the territory"]) {
      expect(t, s).toContain(s);
    }
  });

  it("2 · World Pantry’s Newark brief: identity, local matches, the reference's call prep, fact, source, unknown, route, opener, next action", () => {
    const t = text("read-a-brief");
    for (const s of ["World Pantry", "Newark", "Site", "Reference site", "Outside territory", "operator", "Local matches", "View N eligible", "Edit this search", "Contact the reference company", "attribution", "Evidence", "Confirm on the call", "Corporate office", "Verify first", "Say this", "Once routed, ask:", "Verify the site"]) {
      expect(t, s).toContain(s);
    }
    // The separate Union City returns evidence stays distinct.
    expect(t).toMatch(/Union City[\s\S]*returns address[\s\S]*not say it is the Newark ship point/);
    // Ask who operates the site before asking about the work there.
    expect(t).toMatch(/Ask who operates the site before asking about the work there/);
    // It ends with the choice between the local search and qualifying the reference.
    const last = guideText(GUIDE_CHAPTERS[1].steps.at(-1)!.parts);
    expect(last).toMatch(/Local matches[\s\S]*View N eligible[\s\S]*Verify the site/);
    expect(guideText(GUIDE_CHAPTERS[1].success)).toMatch(/which site[\s\S]*which number[\s\S]*unverified[\s\S]*next/);
  });

  it("3 · peers vs workflow vs product comparisons, filters, details, sources, review holds, open vs select, hidden selections", () => {
    const t = text("evaluate-matches");
    for (const s of ["Company peer", "Workflow comparison", "Product comparison", "Match types", "Match criteria", "Filter matches", "Filters (N)", "Callable", "Needs a number", "Process", "Packing method unconfirmed", "Ask for", "Evidence & details", "Opening question", "source", "Needs review (N)", "Ask first:", "Sources needing a business name (N)", "Name this business", "0 matches", "Edit this search", "opens its record", "Select <facility>", "N selected", "Clear selection", "N hidden by filters", "Show them"]) {
      expect(t, s).toContain(s);
    }
    expect(t).toMatch(/Opening is not selecting/);
  });

  it("4 · territory basis, source age, CRM / do-not-contact, published vs rep-confirmed, correcting a contact, no Apollo", () => {
    const t = text("use-a-facility-record");
    for (const s of ["Territory basis", "In territory", "Packing method unconfirmed", "Formic customer", "Do not contact", "Call prep", "Say this", "Once routed, ask:", "Published", "Rep-confirmed", "Route details", "Verify facility identity", "Verify first", "Then ask the identity question above.", "Correct", "Save contact", "Setup needed — add APOLLO_API_KEY", "Find people"]) {
      expect(t, s).toContain(s);
    }
    // The call-prep dates line starts with the route's basis (BE-PLUMBING 2.5 r1).
    expect(t).toMatch(/where the number came from before its dates \(Published · Page date unknown · Retrieved …\)/);
  });

  it("5 · select eligible facilities, existing or new campaign, duplicates and held entries, reopen the queue", () => {
    const t = text("build-a-campaign");
    for (const s of ["Select <facility>", "N selected", "Add to campaign", "Add N facilities to a campaign", "New campaign name", "Create campaign with N facilities", "Add N to <campaign>", "Already in <campaign> · Open in queue", "already in campaign", "held for review", "same site", "Open call queue", "Campaigns", "Add more from <search>"]) {
      expect(t, s).toContain(s);
    }
  });

  it("6 · route and opener, dial or copy, a dial is not an attempt, how to record and save the outcome", () => {
    const t = text("call-and-log");
    for (const s of ["Review N eligible in <search>", "Find other plants", "never adds or dials", "Opener", "Once routed, ask:", "Call", "Copy number", "not an attempt", "Log outcome", "No answer", "Meeting booked", "Notes", "Save & next", "Retry"]) {
      expect(t, s).toContain(s);
    }
  });

  it("7 · who referred whom, time zone, due callbacks, retained notes, meeting handoff, CSV export", () => {
    const t = text("referrals-callbacks-meetings");
    for (const s of ["Ask for (name)", "Referred by (name)", "Referrer role", "Time zone", "Callbacks due", "Callback due", "Upcoming callbacks · not due yet", "Resume N callbacks due", "notes", "Meeting booked", "Territory rep", "Handoffs", "Next commitment", "Unassigned", "Agreed next step", "Research to verify", "Download CSV", "Export CSV"]) {
      expect(t, s).toContain(s);
    }
  });

  it("8 · date range, denominator and empty state; admin: provider status, territory editing, CRM import preview", () => {
    const t = text("metrics-and-setup");
    for (const s of ["Date range", "All time", "Last 7 days", "denominator", "No completed attempts in this range.", "Dials opened", "How these are counted", "Providers", "Edit territory details", "Save territory", "CRM import", "Preview"]) {
      expect(t, s).toContain(s);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Instructions match the product's behavior (audit findings)          */
/* ------------------------------------------------------------------ */

describe("instructions say what the product actually does", () => {
  const ch = (id: string) => GUIDE_CHAPTERS.find((c) => c.id === id)!;
  const steps = (id: string) => ch(id).steps.map((s) => guideText(s.parts));
  const src = (rel: string) => read(path.join(ROOT, rel));

  it("1 · explains Blocked (what it means, what to do) and the links an interrupted run keeps", () => {
    const t = steps("run-research").join("\n");
    expect(t).toMatch(/Blocked means a match search cannot start; the line under it says why/);
    expect(t).toMatch(/Fix that brief first \(pick its site, or Retry it\)/);
    expect(t).toMatch(/N matches so far or “Partial brief”: open it to use those results now; they stay incomplete until the run finishes/);
    // The product: a blocked cell shows its reason inline (not behind Why), and an interrupted brief keeps "Partial brief".
    expect(src("src/components/research/BatchTable.tsx")).toMatch(/INLINE_REASON = new Set\(\["blocked", "waiting"\]\)/);
    expect(src("src/components/research/batchRows.ts")).toContain('{ label: "Partial brief", href }');
    expect(chapterControls(ch("run-research"))).toContain(CONTROLS.research.soFar);
  });

  it("2 · on a reference brief the Local matches action leads (eligible, held or Edit this search); Add to campaign stays secondary", () => {
    const last = steps("read-a-brief").at(-1)!;
    expect(last).toMatch(/The first action in Local matches · <territory> is the orange primary button: View N eligible · <territory> when the local search has eligible plants, else Review N held or Edit this search\./);
    expect(last).toMatch(/Verify the site opens the site record to qualify World Pantry itself/);
    expect(last).toMatch(/Add to campaign stays secondary on a reference and is disabled, with the reason beside it, while the site is held for review/);
    // The product rule the step describes (BriefView, briefContent): the first derived search leads on a reference
    // brief for every finished variant; verify leads only when nothing else does; the reference's add is secondary.
    const brief = src("src/components/research/BriefView.tsx");
    expect(brief).toContain("const matchesPrimary = !local && (matchRows.length ? leadsWithPrimary(matchRows[0].variant) : true);");
    expect(brief).toContain("const verifyPrimary = !siteVerified && !matchesPrimary && !addPrimary;");
    expect(brief).toMatch(/<AddToCampaign\s+facilityIds=\{\[facilityId\]\}\s+onAdded=\{onAdded\}\s+variant="secondary"/);
    expect(src("src/components/research/briefContent.ts")).toContain('return v === "eligible" || v === "unreviewed" || v === "held" || v === "zero";');
  });

  it("2 · the route step is generic (route type and its help line), with World Pantry's saved values marked as the saved brief", () => {
    const route = steps("read-a-brief").find((s) => s.startsWith("Read the number line"))!;
    expect(route).toMatch(/^Read the number line: the number, its route type and, right under it, whom to ask for\./);
    expect(route).toMatch(/World Pantry’s saved brief shows a Corporate office number/);
    expect(route).toMatch(/A live brief can show another number or type; use the one on your screen\./);
    expect(guideText(ch("read-a-brief").whenToUse)).toMatch(/A brief from a live run can cite other sources or show another number/);
    expect(guideText(ch("read-a-brief").success)).toMatch(/which number is usable \(the number under Contact the reference company, read by its type: in the saved brief the corporate office line/);
    // The call-prep block puts the routing instruction right under the number (CallPrepBlock).
    expect(src("src/components/facility/CallPrepBlock.tsx")).toMatch(/data-prep="number"[\s\S]*data-prep="route-line"/);
  });

  it("2 and 3 · a claim's attribution opens its saved excerpt; each source is one row with its publisher, date and excerpts", () => {
    const all = [...steps("read-a-brief"), ...steps("evaluate-matches")].join("\n");
    expect(all).not.toMatch(/source chip/);
    expect(steps("read-a-brief").join("\n")).toMatch(/Its attribution, publisher · year, opens the saved excerpt under Evidence\./);
    expect(steps("read-a-brief").join("\n")).toMatch(/In Evidence, each source is one row with its publisher, document date and number of excerpts\./);
    expect(steps("evaluate-matches").join("\n")).toMatch(/each document is listed once with its publisher, date and number of excerpts; open it for the excerpts and the original page/);
    // The product: the attribution is an in-page link to the excerpt; each source is one row (sourceIndex).
    const ev = src("src/components/research/Evidence.tsx");
    expect(ev).toContain("aria-label={claimAttributionName(attr.text, attr.title)}");
    expect(ev).toContain('data-field="source-row"');
  });

  it("2 · Contact the reference company (reference brief) and Jump to number and opener (local brief, narrow screens) are described as they ship", () => {
    // A local-target brief (none ships in the saved records) is described in words; the facility page registers the link.
    expect(steps("read-a-brief")[1]).toMatch(/on narrow screens, Jump to number and opener skips to it/);
    expect(CONTROLS.facility.jump.when).toBe("narrow screens (side panel and phone)");
    expect(steps("read-a-brief")[0]).toMatch(/Contact the reference company jumps to its call prep\./);
    const brief = src("src/components/research/BriefView.tsx");
    expect(brief).toMatch(/\{local \? \(\s*<a href=\{prep \? "#prep-number" : "#prep-route"\} className=\{b\.jump\}>\s*\{JUMP_TO_NUMBER\}/);
    expect(brief).toContain('<a href="#reference-contact">{CONTACT_REFERENCE}</a>');
    expect(src("src/components/research/brief.module.css")).toMatch(/@media \(min-width: 1100px\) \{\s*\.jump \{\s*display: none;/);
  });

  it("3 and 4 · rep-rejected rows land under Rejected by a rep, apart from validation failures", () => {
    expect(steps("evaluate-matches").join("\n")).toMatch(/Removed by validation \(N\) keeps rows whose only evidence failed validation; Rejected by a rep \(N\) keeps rows a rep rejected \(on the row or on the site record\)/);
    expect(steps("use-a-facility-record").join("\n")).toMatch(/A rejected facility moves to Rejected by a rep \(N\) on its match lists/);
    expect(src("src/lib/review/content.ts")).toContain('{ code: "rep_rejected", text: "Removed by a rep" }');
    // The matches page splits a rep's own rejection (review code rep_rejected) from a validation failure.
    expect(src("src/components/research/searchFilters.ts")).toContain('x.code === "rep_rejected"');
    expect(src("src/components/research/SavedSearchView.tsx")).toContain("Rejected by a rep ({groups.rejected.length})");
  });

  it("5 · names every form the add result takes, not only Added N to <campaign>", () => {
    const t = steps("build-a-campaign").join("\n");
    expect(t).toMatch(/When something was added it reads Added N to <campaign>/);
    expect(t).toMatch(/“All N already in <campaign>” or “Already in <campaign>”/);
    expect(t).toMatch(/when every site was held, “None added to <campaign>”/);
  });

  it("5 · the dialog shows what will be added before anything is saved; the commit names the count", () => {
    const t = steps("build-a-campaign").join("\n");
    expect(t).toMatch(/The dialog \(Add N facilities to a campaign\) says what will be added before anything is saved/);
    expect(t).toMatch(/keep or edit New campaign name \(it starts as the search’s name\) and choose Create campaign with N facilities/);
    // The product: the name is prefilled from the stored search name; the commit label counts what will be added.
    expect(src("src/components/research/SavedSearchView.tsx")).toContain("suggestedName={data.name}");
    expect(src("src/components/campaigns/AddToCampaign.tsx")).toContain("{createCampaignLabel(willAdd)}");
  });

  it("6 · empty Calls offers one next step from research and never adds or dials", () => {
    const t = steps("call-and-log").join("\n");
    expect(t).toMatch(/With nothing to call yet, Calls offers one next step from your research, such as Review N eligible in <search> \(Find other plants starts a new search\); opening it never adds or dials anyone\./);
    expect(src("src/components/calls/CallsStart.tsx")).toMatch(/opening one never adds a facility or dials anyone/);
  });

  it("6 · names the visible wording of the campaign menu and the queue list", () => {
    const t = steps("call-and-log").join("\n");
    expect(t).toMatch(/Pick the queue in the Campaign menu \(it reads All campaigns or a campaign’s name\)/);
    expect(t).toMatch(/Choose a facility in the queue list \(To call\)/);
  });
});

/* ------------------------------------------------------------------ */
/* Controls exist in the shipping source                               */
/* ------------------------------------------------------------------ */

describe("every control the guide names exists on its page", () => {
  const controls = allControls();

  it("registers each control with a page, a role, an accessible name and source text", () => {
    expect(controls.length).toBeGreaterThan(150);
    for (const c of controls) {
      expect(c.label.trim(), JSON.stringify(c)).not.toBe("");
      expect(c.source.length, c.label).toBeGreaterThan(0);
      if (c.pattern) expect(() => new RegExp(c.name)).not.toThrow();
    }
  });

  it("every bold run in the guide is a registered control", () => {
    const registered = new Set(controls);
    for (const ch of GUIDE_CHAPTERS) for (const c of chapterControls(ch)) expect(registered.has(c), `${ch.id}: ${c.label}`).toBe(true);
  });

  for (const c of allControls()) {
    it(`${c.page} · ${c.role} · ${c.label}`, () => {
      const { text } = pageSource(c.page);
      for (const s of c.source) expect(text.includes(s), `"${s}" in the source of ${c.page}`).toBe(true);
    });
  }

  it("an accessible name matches the printed label (exactly, or by its pattern when the label has no placeholder)", () => {
    const bad: string[] = [];
    for (const c of controls) {
      if (!c.pattern) {
        if (c.name !== c.label) bad.push(`${c.label} ≠ ${c.name}`);
      } else if (!/<|\bN\b|…|YYYY|\bdate\b|\bM\b/.test(c.label) && !new RegExp(c.name).test(c.label)) bad.push(`${c.label} !~ /${c.name}/`);
    }
    expect(bad).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */

/** Ids a page renders, from its source (id="x" literals). */
function idsOn(page: GuidePage): Set<string> {
  const { text } = pageSource(page);
  return new Set([...text.matchAll(/\bid="([A-Za-z][\w-]*)"/g)].map((m) => m[1]));
}

describe("internal links", () => {
  it("every link in the guide maps to an app route, and every anchor to an id on that page", () => {
    for (const ch of GUIDE_CHAPTERS) {
      for (const href of chapterLinks(ch)) {
        const u = new URL(href, "http://x.test/workflow");
        const route = matchRoute(u.pathname);
        expect(route, `${ch.id}: ${href}`).not.toBeNull();
        if (u.hash) {
          const id = u.hash.slice(1);
          if (route === "/workflow") expect(isChapterId(id) || id in GUIDE_SUBSECTIONS, `${ch.id}: ${href}`).toBe(true);
          else expect(idsOn(route!).has(id), `${ch.id}: ${href} → #${id} on ${route}`).toBe(true);
        }
      }
    }
  });

  it("the contextual help links on the brief, matches and calls open existing chapters and pass the rep's place", () => {
    const files = {
      "src/components/research/BriefView.tsx": "read-a-brief",
      "src/components/research/SavedSearchView.tsx": "evaluate-matches",
      "src/components/calls/FacilityBriefPanel.tsx": "call-and-log",
    } as const;
    for (const [file, chapter] of Object.entries(files)) {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      const calls = [...text.matchAll(/guideHref\("([\w-]+)",\s*([^)]+)\)/g)];
      expect(calls.length, file).toBeGreaterThan(0);
      for (const m of calls) {
        expect(isChapterId(m[1]), `${file}: ${m[1]}`).toBe(true);
        expect(m[2].trim(), `${file} passes a from`).not.toBe("");
      }
      expect(calls.map((m) => m[1])).toContain(chapter);
    }
    // The calls panel gets the queue URL with the selected facility from the workbench.
    expect(fs.readFileSync(path.join(ROOT, "src/components/calls/CallWorkbench.tsx"), "utf8")).toMatch(/helpFrom=\{hrefFor\(selected\.facilityId\)\}/);
  });

  it("the help links' visible labels are the ones the guide names", () => {
    expect(fs.readFileSync(path.join(ROOT, "src/components/research/BriefView.tsx"), "utf8")).toContain("How to read this brief");
    expect(fs.readFileSync(path.join(ROOT, "src/components/research/SavedSearchView.tsx"), "utf8")).toContain("{HOW_TO_EVALUATE}");
    expect(HOW_TO_EVALUATE).toBe("How to evaluate matches");
    expect(fs.readFileSync(path.join(ROOT, "src/components/calls/FacilityBriefPanel.tsx"), "utf8")).toContain("How to log a call");
  });
});

/* ------------------------------------------------------------------ */
/* Quick start labels (UG5) and renamed labels (decision 11)           */
/* ------------------------------------------------------------------ */

describe("the Quick start names registered controls", () => {
  const registered = new Set(allControls());
  const bold = (parts: readonly (string | { b: string })[]) => parts.flatMap((p) => (typeof p === "string" ? [] : [p.b]));
  const st = (over: Partial<ResearchState>): ResearchState => ({ phase: "ready", progress: { done: 6, total: 6 }, example: null, primary: null, setupNeeded: false, ...over });
  const example = (brief: string | null, matches: string | null) => ({
    company: "Example Crackers Co.",
    brief: brief ? { label: brief, href: "/research/briefs/b1" } : null,
    matches: matches ? { label: matches, href: "/research/searches/s1" } : null,
    briefState: "Ready",
    matchesState: "Ready",
  });

  it("every bold run in steps.ts is a guide control", () => {
    for (const s of WORKFLOW_STEPS) {
      for (const b of bold(s.instruction)) {
        const c = quickStartControl(b);
        expect(c, `step ${s.n}: ${b}`).not.toBeNull();
        expect(registered.has(c!), `step ${s.n}: ${b}`).toBe(true);
      }
    }
  });

  it("every bold run of the adapted step 1 is a guide control, whatever the Research tab shows", () => {
    const states: ResearchState[] = [
      st({ example: example("Open brief", "View 3 eligible") }),
      st({ example: example("Open brief", "Review 2 held") }),
      st({ example: example("Open brief", "0 matches") }),
      st({ example: example("Open brief", null) }),
      st({ example: example("Saved brief · Nov 18, 2026", "2 saved matches"), setupNeeded: true }),
      st({ example: example("Partial brief", "3 matches so far"), setupNeeded: true }),
      st({ example: example("Pick a site", null) }),
      st({ phase: "running", example: example(null, null) }),
      st({ phase: "attention", primary: "Retry Example Crackers Co. brief", example: example(null, null) }),
      st({ phase: "attention", primary: null, example: example(null, null) }),
    ];
    for (const state of states) {
      for (const b of bold(firstStep(state).instruction)) {
        const c = quickStartControl(b);
        expect(c, `${state.phase}: ${b}`).not.toBeNull();
        expect(registered.has(c!), `${state.phase}: ${b}`).toBe(true);
      }
    }
  });

  it("each step is one short instruction (one sentence, under 140 characters)", () => {
    for (const s of WORKFLOW_STEPS) {
      const t = s.instruction.map((p) => (typeof p === "string" ? p : p.b)).join("");
      expect(t.length, s.title).toBeLessThan(140);
      expect(t.replace(/\.$/, "").includes(". "), s.title).toBe(false);
    }
  });
});

describe("no renamed label survives in the guide", () => {
  const all = [
    ...GUIDE_CHAPTERS.map((c) => guideText(chapterTexts(c))),
    ...allControls().map((c) => c.label),
    ...WORKFLOW_STEPS.map((s) => s.instruction.map((p) => (typeof p === "string" ? p : p.b)).join("")),
  ].join("\n");

  it("prints none of the labels the pilot pass retired", () => {
    for (const old of [
      "View East Bay matches",
      "East Bay matches",
      "View N matches",
      "Review N matches",
      "Review selection",
      "Add to campaign adds",
      "Jump to route and opener",
      "What the match types mean",
      "Route and next step",
      "Ask for:",
      "Evidence (N sources)",
      "CRM status unknown",
      "source chip",
      "Upcoming callbacks (N)",
    ]) {
      expect(all, old).not.toContain(old);
    }
    // The row disclosure is "Evidence & details"; a bare "Details" control no longer exists.
    expect(allControls().map((c) => c.label)).not.toContain("Details");
  });

  it("names no territory or rep outside a labeled example", () => {
    for (const ch of GUIDE_CHAPTERS) {
      const body = guideText([...ch.whenToUse, ...ch.steps.flatMap((s) => s.parts), ...ch.success]);
      expect(body, ch.id).not.toMatch(/East Bay|\bNick\b/);
    }
    for (const s of WORKFLOW_STEPS) expect(`${s.previewLabel} ${s.instruction.map((p) => (typeof p === "string" ? p : p.b)).join("")}`).not.toMatch(/East Bay|\bNick\b/);
  });
});
