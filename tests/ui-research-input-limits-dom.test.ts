/**
 * Pilot review fix (finding 3, round 2; K26 "one limit for client and server"): the Research tools' text fields carry
 * their routes' limits as maxLength — What to find (DISCOVER_QUERY_MAX), the Edit this search name (SEARCH_NAME_MAX),
 * Name or domain (COMPANY_QUERY_MAX) — and whatever value reaches submit (a prefill from an older search, or text the
 * browser did not stop) is posted at or under that limit. tests/ui-research-input-limits.test.ts proves each limit is
 * the route's own.
 *
 * Mounted with react-dom/client in node against a minimal fake DOM (tests/helpers/fakeDom.ts), which, unlike a
 * browser, does not enforce maxLength: an over-long value set on the field stands in for one the browser let through.
 * Canned API answers, TEST DATA only: no app server, no ./data, no network, no browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The DOM must exist before react-dom/client is imported (it checks once, at import time).
const dom = await vi.hoisted(async () => {
  const { installFakeDom } = await import("./helpers/fakeDom");
  const d = installFakeDom("http://localhost/research");
  // react-dom reads `"oninput" in document` once at import to choose the `input` event for onChange (a browser has
  // it); without it, it falls back to an old-IE polyfill the fake DOM cannot run, and typing never reaches state.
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

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BriefSummary, SavedSearchView } from "../src/lib/api-types";
import { COMPANY_QUERY_MAX, DISCOVER_QUERY_MAX, DiscoverTool, ResearchCompanyTool, SEARCH_NAME_MAX } from "../src/components/research/ResearchTools";
import { FakeEvent, type FakeElement, type FakeInput } from "./helpers/fakeDom";
import { zeroSearch } from "./ui-research-matches-fixtures";

const ACTIVE = { id: "terr_harbor", name: "Harbor District" };
const BRIEFS: BriefSummary[] = [
  {
    id: "brf_2",
    runId: null,
    query: "Pantry Partners (Fixture)",
    orgName: "Pantry Partners (Fixture)",
    facilityId: null,
    facilityName: null,
    city: "Fairfield",
    state: "CA",
    territoryStatus: "outside",
    status: "ready",
    provenance: "fixture",
    asOf: "2026-11-18",
    headline: "",
    updatedAt: "2026-11-18T17:00:00Z",
  },
];

/** Invented text of exactly `n` characters with no edge whitespace. */
const longText = (seed: string, n: number) => (seed + " ").repeat(Math.ceil(n / (seed.length + 1)) + 1).slice(0, n).replace(/\s$/, "x");
const LONG_REQUEST = longText("Test harbor snack makers packing bags into cases for retail", 450);
const LONG_COMPANY = longText("Test Harbor Pantry Partners Fixture Foods", 250);

/** An older search whose stored request is longer than the route now takes (the edit prefill must not carry it over). */
const LONG: SavedSearchView = zeroSearch({
  id: "ss_long",
  editDraft: {
    query: LONG_REQUEST,
    kind: "plain",
    referenceBriefId: null,
    referenceOrgName: null,
    name: "Harbor kitting plants (Fixture)",
    territoryId: "terr_harbor",
    territoryName: "Harbor District",
  },
});

let requests: { method: string; path: string; body: unknown }[] = [];

function answer(method: string, p: string): { status: number; json: unknown } {
  if (method === "POST" && p === "/api/discover") return { status: 202, json: { runId: "run_new", status: "queued" } };
  if (method === "POST" && p === "/api/research") return { status: 202, json: { runId: "run_co", status: "queued" } };
  if (p === "/api/searches/ss_zero") return { status: 200, json: zeroSearch() };
  if (p === "/api/searches/ss_long") return { status: 200, json: LONG };
  if (p === "/api/runs/run_new") {
    return { status: 200, json: { id: "run_new", status: "succeeded", savedSearchId: "ss_new", outputBriefId: null, statusReason: null, lastError: null, canRetry: false } };
  }
  if (p === "/api/runs/run_co") {
    return { status: 200, json: { id: "run_co", status: "succeeded", savedSearchId: null, outputBriefId: "brf_new", statusReason: null, lastError: null, canRetry: false } };
  }
  return { status: 404, json: { error: "Not found (test)" } };
}

const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url.pathname, body });
  const a = answer(method, url.pathname);
  return new Response(JSON.stringify(a.json), { status: a.status, headers: { "content-type": "application/json" } });
});

let root: Root;
let container: FakeElement;

/** Let fetches resolve and React commit (and run effects) — a few macrotask turns inside act. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount(url: string, el: ReactElement) {
  dom.navigate(url, "replace");
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => {
    root.render(el);
  });
  await settle();
}
const mountDiscover = (url: string) => mount(url, createElement(DiscoverTool, { briefs: BRIEFS, setupLine: null, activeTerritory: ACTIVE }));
const mountCompany = () => mount("/research", createElement(ResearchCompanyTool, { setupLine: null }));

const inputEndingWith = (sel: string, suffix: string) =>
  container.querySelector(sel)!.descendants().find((e) => e.localName === "input" && e.id.endsWith(suffix)) as FakeInput | undefined;
const findSimilar = (suffix: string) => inputEndingWith("section#find-similar", suffix);
const companyInput = () => container.querySelector("section#research-company")!.descendants().find((e) => e.localName === "input") as FakeInput;

/** A value the browser let through (typed or pasted), then an `input` event — what React's onChange listens for. */
async function enter(input: FakeInput, value: string) {
  (input as FakeInput & { type: string }).type = "text";
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new FakeEvent("input", { bubbles: true }));
  });
}

async function submit(sectionSel: string) {
  const form = container.querySelector(sectionSel)!.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new FakeEvent("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

const posts = () => requests.filter((r) => r.method !== "GET");

beforeEach(() => {
  requests = [];
  fetchStub.mockClear();
  vi.stubGlobal("fetch", fetchStub);
  dom.document.activeElement = dom.document.body;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.parentNode?.removeChild(container);
  vi.unstubAllGlobals();
});

describe("Research tools hold every text field to its route's limit", () => {
  it("What to find carries DISCOVER_QUERY_MAX as maxLength, in a new search and in Edit this search", async () => {
    await mountDiscover("/research");
    expect(findSimilar("-q")!.getAttribute("maxlength")).toBe(String(DISCOVER_QUERY_MAX));

    await act(async () => dom.navigate("/research?edit=ss_zero#find-similar"));
    await settle();
    expect(findSimilar("-q")!.getAttribute("maxlength")).toBe(String(DISCOVER_QUERY_MAX));
    expect(findSimilar("-name")!.getAttribute("maxlength")).toBe(String(SEARCH_NAME_MAX));
  });

  it("a 450-character request in a new search is posted at DISCOVER_QUERY_MAX, not rejected after submit", async () => {
    await mountDiscover("/research");
    await enter(findSimilar("-q")!, LONG_REQUEST);
    expect(findSimilar("-q")!.value).toBe(LONG_REQUEST); // the fake DOM let it through, as a browser without the limit would
    await submit("section#find-similar");

    const sent = posts();
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe("/api/discover");
    const q = (sent[0].body as { query: string }).query;
    expect(q.length).toBeLessThanOrEqual(DISCOVER_QUERY_MAX);
    expect(q).toBe(LONG_REQUEST.slice(0, DISCOVER_QUERY_MAX).trim());
    expect(dom.history.at(-1)).toBe("/research/searches/ss_new");
  });

  it("Edit this search on an older over-long request prefills and posts it within DISCOVER_QUERY_MAX", async () => {
    await mountDiscover("/research");
    await act(async () => dom.navigate("/research?edit=ss_long#find-similar"));
    await settle();
    expect(findSimilar("-q")!.value.length).toBeLessThanOrEqual(DISCOVER_QUERY_MAX);

    await submit("section#find-similar");
    const sent = posts();
    expect(sent).toHaveLength(1);
    const body = sent[0].body as { query: string; name?: string; editedFromSearchId?: string };
    expect(body.query.length).toBeLessThanOrEqual(DISCOVER_QUERY_MAX);
    expect(body.editedFromSearchId).toBe("ss_long");
    expect(body.name).toBe("Harbor kitting plants (Fixture)");
  });

  it("Name or domain carries COMPANY_QUERY_MAX as maxLength, and a 250-character entry is posted within it", async () => {
    await mountCompany();
    expect(companyInput().getAttribute("maxlength")).toBe(String(COMPANY_QUERY_MAX));

    await enter(companyInput(), LONG_COMPANY);
    expect(companyInput().value).toBe(LONG_COMPANY);
    await submit("section#research-company");

    const sent = posts();
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe("/api/research");
    const q = (sent[0].body as { query: string }).query;
    expect(q.length).toBeLessThanOrEqual(COMPANY_QUERY_MAX);
    expect(q).toBe(LONG_COMPANY.slice(0, COMPANY_QUERY_MAX).trim());
  });
});
