/**
 * The Research home's own runs (pilot report: "Research a company" for Creative Werks, then back on /research the run
 * could not be found). GET /api/runs lists the rep's own runs that have no brief row yet; Research home shows them at
 * the top of "Your research" ("Creative Werks · Researching…", or "Failed" with its reason and Retry), polls every
 * 2 s while one is queued or running, and reads the briefs again when one settles so it moves into the brief rows
 * (and its "Pick a site · <company>" reaches the action bar). A poll read before a Retry was answered but answering
 * after it is dropped, so it never puts the old Failed row back nor stops the polling. Hidden when there are none or
 * the list cannot be read.
 * Your research lists the own briefs only once the reference batch has launched (before that the open history lists
 * them), and the #research-company landing waits until the batch, the briefs and the runs are in, so no section is
 * inserted above the field after it took focus.
 *
 * The whole ResearchHome mounted with react-dom/client in node against the minimal fake DOM (tests/helpers/fakeDom.ts),
 * canned API answers, setInterval faked. TEST DATA only: no app server, no ./data, no network, no browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The DOM must exist before react-dom/client is imported (it checks once, at import time).
const dom = await vi.hoisted(async () => {
  const { installFakeDom } = await import("./helpers/fakeDom");
  const d = installFakeDom("http://localhost/research");
  (d.document as unknown as Record<string, unknown>).oninput = null;
  return d;
});

vi.mock("next/navigation", async () => {
  const React = await import("react");
  const subscribe = (l: () => void) => dom.onNavigate(l);
  const loc = () => dom.window.location;
  return {
    useSearchParams() {
      const search = React.useSyncExternalStore(subscribe, () => loc().search, () => "");
      return React.useMemo(() => new URLSearchParams(search), [search]);
    },
    usePathname() {
      return React.useSyncExternalStore(subscribe, () => loc().pathname, () => "/");
    },
    useRouter() {
      return {
        push: (url: string) => dom.navigate(url, "push"),
        replace: (url: string) => dom.navigate(url, "replace"),
        back() {},
        forward() {},
        refresh() {},
        prefetch() {},
      };
    },
  };
});

vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: ({ href, children, ...rest }: { href: string; children?: unknown } & Record<string, unknown>) =>
      React.createElement("a", { href, ...rest }, children as never),
  };
});

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BatchView, BriefSummary, ProviderStatus, RunView, WorkspaceView } from "../src/lib/api-types";
import { ResearchHome } from "../src/components/research/ResearchHome";
import { FakeElement, FakeEvent } from "./helpers/fakeDom";

/* ---------------- canned API answers (fixture data) ---------------- */

const REF = ["Harbor Crackers (Fixture)", "Delta Pantry (Fixture)", "Ridge Foods (Fixture)"];

function batchRun(slot: number): RunView {
  const company = slot <= 3;
  return {
    id: `run_${slot}`,
    batchId: "batch_1",
    slot,
    kind: company ? "company_research" : "discovery",
    label: company ? `${REF[slot - 1]} — company brief` : `Local plants like ${REF[slot - 4]}`,
    input: company ? { query: REF[slot - 1] } : { query: "Local plants", kind: "reference_brief" },
    dependsOnRunId: company ? null : `run_${slot - 3}`,
    status: "succeeded",
    statusReason: null,
    mode: "fixture",
    provider: "fixture",
    queries: [],
    criteria: null,
    referenceBriefId: null,
    outputBriefId: company ? `brf_${slot}` : null,
    savedSearchId: company ? null : `ss_${slot}`,
    resultCount: company ? null : 2,
    attemptCount: 1,
    lastError: null,
    startedAt: "2026-11-20T17:00:00.000Z",
    finishedAt: "2026-11-20T17:01:00.000Z",
    updatedAt: "2026-11-20T17:01:00.000Z",
    hasSavedOutput: false,
    canRetry: false,
  };
}

function brief(id: string, over: Partial<BriefSummary> = {}): BriefSummary {
  return {
    id,
    runId: null,
    query: id,
    orgName: id,
    facilityId: null,
    facilityName: null,
    city: null,
    state: null,
    territoryStatus: null,
    status: "ready",
    provenance: "fixture",
    asOf: "2026-11-20",
    headline: "",
    updatedAt: "2026-11-20T17:00:00.000Z",
    ...over,
  };
}

const batchBriefs = [1, 2, 3].map((n) => brief(`brf_${n}`, { runId: `run_${n}`, query: REF[n - 1], orgName: REF[n - 1], city: "Reno", state: "NV" }));
const olderOwn = brief("brf_old", { runId: "run_adhoc_old", query: "Bay Bakery (Fixture)", orgName: "Bay Bakery (Fixture)", city: "Oakland", state: "CA" });
const creativeBrief = brief("brf_cw", {
  runId: "run_cw",
  query: "Creative Werks (Fixture)",
  orgName: "Creative Werks (Fixture)",
  status: "needs_site_selection",
  headline: "Creative Werks (Fixture): 3 possible sites — select the plant to brief",
  asOf: "2026-12-03",
  updatedAt: "2026-12-03T16:00:00.000Z",
});

/** The pilot report's run: Research a company for Creative Werks with the Bartlett plant's address. */
function cwRun(over: Partial<RunView> = {}): RunView {
  return {
    ...batchRun(1),
    id: "run_cw",
    batchId: null,
    slot: null,
    kind: "company_research",
    label: "Research: Creative Werks (Fixture) — 1350 Munger Rd, Bartlett, IL 60103",
    input: {
      query: "Creative Werks (Fixture)",
      hints: { locationSource: "rep", expectedStreet: "1350 Munger Rd", expectedCity: "Bartlett", expectedState: "IL", expectedZip: "60103" },
    },
    status: "running",
    mode: null,
    provider: "claude",
    outputBriefId: null,
    savedSearchId: null,
    resultCount: null,
    attemptCount: 1,
    startedAt: "2026-12-03T15:58:00.000Z",
    finishedAt: null,
    updatedAt: "2026-12-03T15:58:00.000Z",
    ...over,
  } as RunView;
}

const PROVIDERS: ProviderStatus = {
  search: { provider: "claude", configured: true, label: "Claude web search", model: "claude-test" },
  apollo: { configured: false, missing: "APOLLO_API_KEY" },
  geocoder: { provider: "none", configured: false },
  sdrName: "Nick",
  callbackNumber: null,
};

let launched = true;
let ownRuns: RunView[] = [];
let runsAnswer: "ok" | "missing" = "ok";
let briefs: BriefSummary[] = [];
let retryAnswer: RunView | null = null;
let requests: { method: string; path: string }[] = [];

function batch(): BatchView {
  return launched
    ? { id: "batch_1", name: "First research batch", status: "completed", launchedAt: "2026-11-20T17:00:00.000Z", finishedAt: "2026-11-20T17:02:00.000Z", runs: [1, 2, 3, 4, 5, 6].map(batchRun) }
    : { id: "batch_1", name: "First research batch", status: "defined", launchedAt: null, finishedAt: null, runs: [] };
}

function answer(method: string, p: string): { status: number; json: unknown } {
  if (p === "/api/workspace") {
    const ws: WorkspaceView = {
      providers: PROVIDERS,
      batch: batch(),
      counts: { facilities: 0, callableFacilities: 0, campaigns: 0, openFollowUps: 0, dueFollowUps: 0, callAttempts: 0 },
      freshWorkspace: !launched,
      territory: { id: "terr_1", name: "Harbor District", zoneCount: 4 },
    };
    return { status: 200, json: ws };
  }
  if (p === "/api/batch") return { status: 200, json: batch() };
  if (p === "/api/settings/providers") return { status: 200, json: PROVIDERS };
  if (p === "/api/briefs") return { status: 200, json: briefs };
  if (p === "/api/searches") return { status: 200, json: [] };
  if (p === "/api/runs") return runsAnswer === "ok" ? { status: 200, json: ownRuns } : { status: 404, json: { error: "Not found (test)" } };
  if (method === "POST" && /^\/api\/runs\/[^/]+\/retry$/.test(p) && retryAnswer) {
    const run = retryAnswer;
    ownRuns = ownRuns.map((r) => (r.id === run.id ? run : r));
    return { status: 202, json: run };
  }
  return { status: 404, json: { error: "Not found (test)" } };
}

/**
 * The next request to `method path` is held until the test releases it. `readAt`: "send" answers from the server
 * state when the request was sent (a read the server served before a later write), "release" from the state when it
 * is released (a write the server applies only then).
 */
let holds: { method: string; path: string; readAt: "send" | "release" }[] = [];
let held: { method: string; path: string; release: () => void }[] = [];

const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  const method = (init?.method ?? "GET").toUpperCase();
  requests.push({ method, path: url.pathname });
  const hold = holds.find((h) => h.method === method && h.path === url.pathname);
  let a = hold?.readAt === "release" ? null : answer(method, url.pathname);
  if (hold) {
    holds = holds.filter((h) => h !== hold);
    await new Promise<void>((release) => held.push({ method, path: url.pathname, release }));
  }
  a ??= answer(method, url.pathname);
  return new Response(JSON.stringify(a.json), { status: a.status, headers: { "content-type": "application/json" } });
});

/* ---------------- mounting ---------------- */

let root: Root;
let container: FakeElement;

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount(url: string) {
  dom.navigate(url, "replace");
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => {
    root.render(createElement(ResearchHome));
  });
  await settle();
}

/** Advance the faked setInterval clock (the 2 s polls), then let the fetches resolve. */
async function tick(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await settle();
}

/** Let a held request answer (the oldest one to `method path`), then let the page take it in. */
async function release(method: string, p: string) {
  const i = held.findIndex((h) => h.method === method && h.path === p);
  expect(i).toBeGreaterThan(-1);
  const [h] = held.splice(i, 1);
  await act(async () => h.release());
  await settle();
}

const squish = (t: string) => t.replace(/\s+/g, " ").trim();
const own = () => container.querySelector('[data-field="own-research"]');
const runRows = () => own()?.querySelectorAll('[data-field="own-run"]') ?? [];
const gets = (p: string) => requests.filter((r) => r.method === "GET" && r.path === p).length;
const order = (el: FakeElement | null) => (el ? dom.document.documentElement.descendants().indexOf(el) : -1);
const actionBar = () => container.querySelector("main")!.children[1];

beforeEach(() => {
  launched = true;
  ownRuns = [];
  runsAnswer = "ok";
  briefs = [...batchBriefs];
  retryAnswer = null;
  requests = [];
  holds = [];
  held = [];
  fetchStub.mockClear();
  vi.stubGlobal("fetch", fetchStub);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  dom.document.activeElement = dom.document.body;
  dom.document.scrolledTo = [];
});

afterEach(async () => {
  for (const h of held.splice(0)) h.release();
  await act(async () => root.unmount());
  container.parentNode?.removeChild(container);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Your research: the rep's own runs without a brief yet", () => {
  it("an in-flight run is at the top, polled every 2 s, and moves into the brief rows when it settles", async () => {
    ownRuns = [cwRun()];
    briefs = [olderOwn, ...batchBriefs];
    await mount("/research");

    const section = own()!;
    expect(section).not.toBeNull();
    expect(squish(section.querySelector("h2")!.textContent)).toBe("Your research");
    // Between the reference companies and the tools.
    expect(order(section)).toBeGreaterThan(order(container.querySelector('section[aria-labelledby="ref-h"]')));
    expect(order(section)).toBeLessThan(order(container.querySelector("section#research-company")));
    // The run first, then the own brief; never a reference brief.
    const items = section.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute("data-field")).toBe("own-run");
    const row = squish(items[0].textContent);
    expect(row).toContain("Creative Werks (Fixture)");
    expect(row).toContain("1350 Munger Rd, Bartlett, IL 60103");
    expect(row).toContain("Researching…");
    expect(items[0].querySelector("a")).toBeNull(); // nothing to open yet
    expect(items[0].querySelector('[role="status"]')).not.toBeNull();
    expect(items[0].querySelector(".spin")).not.toBeNull();
    expect(items[1].querySelector("a")!.getAttribute("href")).toBe("/research/briefs/brf_old");
    expect(squish(section.textContent)).not.toContain("Harbor Crackers");

    // Polls while it runs.
    expect(gets("/api/runs")).toBe(1);
    await tick(2000);
    expect(gets("/api/runs")).toBe(2);
    expect(runRows()).toHaveLength(1);

    // It settles: several sites found, a brief waits on a site choice.
    ownRuns = [];
    briefs = [creativeBrief, olderOwn, ...batchBriefs];
    const briefReads = gets("/api/briefs");
    await tick(2000);
    expect(gets("/api/briefs")).toBe(briefReads + 1);
    expect(runRows()).toHaveLength(0);
    const rows = own()!.querySelectorAll("li");
    expect(rows.map((li) => li.querySelector("a")?.getAttribute("href"))).toEqual(["/research/briefs/brf_cw", "/research/briefs/brf_old"]);
    expect(squish(rows[0].textContent)).toContain("Pick a site");
    const pick = actionBar().querySelector("a")!;
    expect(squish(pick.textContent)).toBe("Pick a site · Creative Werks (Fixture)");
    expect(pick.getAttribute("href")).toBe("/research/briefs/brf_cw");

    // Nothing is running any more: the polling stopped.
    const polls = gets("/api/runs");
    await tick(6000);
    expect(gets("/api/runs")).toBe(polls);
  });

  it("a failed run says why and offers Retry, which retries it and polls again", async () => {
    ownRuns = [cwRun({ status: "failed", lastError: "Claude web search failed: overloaded (Fixture)", canRetry: true, finishedAt: "2026-12-03T16:05:00.000Z" })];
    await mount("/research");
    const row = runRows()[0];
    expect(squish(row.textContent)).toContain("Failed");
    expect(squish(row.textContent)).toContain("Claude web search failed: overloaded (Fixture)");
    const button = row.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("Retry Creative Werks (Fixture)");
    expect(squish(button.textContent)).toBe("Retry");
    // Not running: no polling.
    await tick(4000);
    expect(gets("/api/runs")).toBe(1);

    retryAnswer = cwRun({ status: "queued", attemptCount: 2 });
    await act(async () => {
      button.dispatchEvent(new FakeEvent("click", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(requests.filter((r) => r.method === "POST")).toEqual([{ method: "POST", path: "/api/runs/run_cw/retry" }]);
    expect(squish(runRows()[0].textContent)).toContain("Queued");
    expect(runRows()[0].querySelector("button")).toBeNull();
    await tick(2000);
    expect(gets("/api/runs")).toBe(2);
  });

  it("a poll sent while Retry is in flight but answered after it never puts the old Failed back, and polling goes on", async () => {
    ownRuns = [cwRun({ status: "failed", lastError: "Claude web search failed: overloaded (Fixture)", canRetry: true, finishedAt: "2026-12-03T16:05:00.000Z" })];
    await mount("/research");
    const button = runRows()[0].querySelector("button")!;

    // The server applies the retry when the POST answers; the poll the click started was read before that.
    retryAnswer = cwRun({ status: "queued", attemptCount: 2 });
    holds = [
      { method: "POST", path: "/api/runs/run_cw/retry", readAt: "release" },
      { method: "GET", path: "/api/runs", readAt: "send" },
    ];
    await act(async () => {
      button.dispatchEvent(new FakeEvent("click", { bubbles: true, cancelable: true }));
    });
    await settle();
    await tick(2000);
    expect(held.map((h) => `${h.method} ${h.path}`)).toEqual(["POST /api/runs/run_cw/retry", "GET /api/runs"]);

    await release("POST", "/api/runs/run_cw/retry");
    expect(runRows()[0].getAttribute("data-status")).toBe("queued");
    // The poll now answers with the run's old Failed row: it was read before the retry, so it no longer counts.
    await release("GET", "/api/runs");
    expect(runRows()[0].getAttribute("data-status")).toBe("queued");
    expect(squish(runRows()[0].textContent)).toContain("Queued");
    expect(runRows()[0].querySelector("button")).toBeNull();
    // Still polling: the next poll reads the requeued run.
    const polls = gets("/api/runs");
    await tick(2000);
    expect(gets("/api/runs")).toBe(polls + 1);
    expect(runRows()[0].getAttribute("data-status")).toBe("queued");
  });

  it("a poll sent before Retry (another run keeps the polling going) but answered after it is dropped too", async () => {
    const delta = cwRun({ id: "run_delta", label: "Research: Delta Foods (Fixture)", input: { query: "Delta Foods (Fixture)" } });
    ownRuns = [delta, cwRun({ status: "failed", lastError: "Timed out (Fixture)", canRetry: true, finishedAt: "2026-12-03T16:05:00.000Z" })];
    await mount("/research");
    const cwRow = () => runRows().find((r) => r.textContent.includes("Creative Werks"))!;
    expect(cwRow().getAttribute("data-status")).toBe("failed");

    // The poll is sent (and read: Delta running, Creative Werks failed) before the rep clicks Retry.
    holds = [{ method: "GET", path: "/api/runs", readAt: "send" }];
    await tick(2000);
    expect(held).toHaveLength(1);
    retryAnswer = cwRun({ status: "queued", attemptCount: 2 });
    await act(async () => {
      cwRow().querySelector("button")!.dispatchEvent(new FakeEvent("click", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(cwRow().getAttribute("data-status")).toBe("queued");

    await release("GET", "/api/runs");
    expect(cwRow().getAttribute("data-status")).toBe("queued");
    // Later polls count again.
    ownRuns = ownRuns.map((r) => (r.id === "run_cw" ? cwRun({ status: "running", attemptCount: 2 }) : r));
    await tick(2000);
    expect(cwRow().getAttribute("data-status")).toBe("running");
  });

  it("hidden when there is nothing of the rep's own, and when the list cannot be read (no error shown)", async () => {
    await mount("/research");
    expect(own()).toBeNull();
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);

    runsAnswer = "missing";
    await mount("/research");
    expect(own()).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("before the batch launches, own briefs are not listed twice above the open history; runs still are", async () => {
    launched = false;
    briefs = [olderOwn];
    await mount("/research");
    expect(own()).toBeNull();
    const history = container.querySelector("details#history-briefs")!;
    expect(history.hasAttribute("open")).toBe(true);
    expect(history.querySelector("a")!.getAttribute("href")).toBe("/research/briefs/brf_old");
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);

    ownRuns = [cwRun()];
    await mount("/research");
    expect(runRows()).toHaveLength(1);
    expect(own()!.querySelectorAll("li")).toHaveLength(1);
  });

  it("#research-company lands once the batch, the briefs and the runs are in: Your research is already above the field", async () => {
    ownRuns = [cwRun()];
    briefs = [olderOwn, ...batchBriefs];
    const seen: boolean[] = [];
    const proto = FakeElement.prototype as unknown as { scrollIntoView: () => void };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = function (this: FakeElement) {
      if (this.id === "research-company") seen.push(!!dom.document.querySelector('[data-field="own-research"]'));
      return original.call(this);
    };
    try {
      await mount("/research#research-company");
    } finally {
      proto.scrollIntoView = original;
    }
    expect(seen).toEqual([true]);
    const nameField = container.querySelector("section#research-company")!.querySelector("input");
    expect(dom.document.activeElement).toBe(nameField);
  });
});
