/**
 * Pilot review fix (finding 17; docs/pilot/IMPLEMENTATION_PLAN.md B10, decision 8): "Edit this search" on a Research
 * home row links to /research?edit=<searchId>#find-similar, a client navigation to the SAME page. Next keeps the page
 * (and Find similar plants) mounted, pushState fires no hashchange, and only the router's search params change. The
 * form must still enter edit mode, prefill the query, reference and name, move focus into the form, and submit with
 * editedFromSearchId — exactly as on a full load.
 *
 * Mounted with react-dom/client in node against a minimal fake DOM (tests/helpers/fakeDom.ts); next/navigation is a
 * test double whose useSearchParams follows history.pushState like Next's router. Canned API answers, TEST DATA only:
 * no app server, no ./data, no network, no browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The DOM must exist before react-dom/client is imported (it checks once, at import time).
const dom = await vi.hoisted(async () => {
  const { installFakeDom } = await import("./helpers/fakeDom");
  return installFakeDom("http://localhost/research");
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
import type { BriefSummary, SavedSearchView } from "../src/lib/api-types";
import { DiscoverTool, SEARCH_NAME_MAX } from "../src/components/research/ResearchTools";
import { FakeEvent, type FakeElement, type FakeInput, type FakeSelect } from "./helpers/fakeDom";
import { zeroSearch } from "./ui-research-matches-fixtures";

const ACTIVE = { id: "terr_north", name: "North Shore" };
const brief = (id: string, orgName: string): BriefSummary => ({
  id,
  runId: null,
  query: orgName,
  orgName,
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
});
const BRIEFS = [brief("brf_2", "Pantry Partners (Fixture)"), brief("brf_7", "Ridge Snacks (Fixture)")];
const ZERO = zeroSearch();
const OTHER: SavedSearchView = zeroSearch({
  id: "ss_other",
  name: "Ridge snack plants (Fixture)",
  referenceBriefId: "brf_7",
  referenceOrgName: "Ridge Snacks (Fixture)",
  editDraft: {
    query: "Snack makers packing bags into cases",
    kind: "reference_brief",
    referenceBriefId: "brf_7",
    referenceOrgName: "Ridge Snacks (Fixture)",
    name: "Ridge snack plants (Fixture)",
    territoryId: "terr_north",
    territoryName: "North Shore",
  },
});

let requests: { method: string; path: string; body: unknown }[] = [];

function answer(method: string, p: string): { status: number; json: unknown } {
  if (method === "POST" && p === "/api/discover") return { status: 202, json: { runId: "run_new", status: "queued" } };
  if (p === "/api/searches/ss_zero") return { status: 200, json: ZERO };
  if (p === "/api/searches/ss_other") return { status: 200, json: OTHER };
  if (p === "/api/runs/run_new") {
    return { status: 200, json: { id: "run_new", status: "succeeded", savedSearchId: "ss_new", outputBriefId: null, statusReason: null, lastError: null, canRetry: false } };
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

async function mount(url: string) {
  dom.navigate(url, "replace");
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => {
    root.render(createElement(DiscoverTool, { briefs: BRIEFS, setupLine: null, activeTerritory: ACTIVE }));
  });
  await settle();
}

const section = () => container.querySelector("section#find-similar")!;
const heading = () => section().querySelector("h2")!.textContent;
const inputEndingWith = (suffix: string) => section().descendants().find((e) => e.localName === "input" && e.id.endsWith(suffix)) as FakeInput | undefined;
const nameInput = () => inputEndingWith("-name");
const queryInput = () => inputEndingWith("-q")!;
const referenceSelect = () => section().querySelector("select") as FakeSelect;
const gets = () => requests.filter((r) => r.method === "GET").map((r) => r.path);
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

describe("Edit this search on the Research home (same-page soft navigation)", () => {
  it("a client navigation to /research?edit=<id>#find-similar enters edit mode, prefills, and focuses the form", async () => {
    await mount("/research");
    expect(heading()).toBe("Find similar plants");
    expect(nameInput()).toBeUndefined();
    expect(gets()).toEqual([]);

    // The row link: Next pushes the URL; the page stays mounted; no hashchange.
    await act(async () => dom.navigate("/research?edit=ss_zero#find-similar"));
    await settle();

    expect(heading()).toBe("Edit this search");
    expect(section().getAttribute("data-mode")).toBe("edit");
    expect(nameInput()!.value).toBe("Harbor fulfillment plants (Fixture)");
    expect(queryInput().value).toBe("Fulfillment centers kitting variety packs");
    expect(referenceSelect().value).toBe("brf_2");
    expect(section().querySelector("[data-field=edit-territory]")!.textContent).toContain("Harbor District");
    // Focus moved into the form: its first field, the editable name.
    expect(dom.document.activeElement).toBe(nameInput());
    // Nothing but the search's GET before submit.
    expect(gets()).toEqual(["/api/searches/ss_zero"]);
    expect(posts()).toEqual([]);
  });

  it("submitting after the soft navigation posts once with editedFromSearchId and opens the new search", async () => {
    await mount("/research");
    await act(async () => dom.navigate("/research?edit=ss_zero#find-similar"));
    await settle();

    const form = section().querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new FakeEvent("submit", { bubbles: true, cancelable: true }));
    });
    await settle();

    expect(posts()).toEqual([
      {
        method: "POST",
        path: "/api/discover",
        body: {
          query: "Fulfillment centers kitting variety packs",
          kind: "reference_brief",
          referenceBriefId: "brf_2",
          name: "Harbor fulfillment plants (Fixture)",
          editedFromSearchId: "ss_zero",
        },
      },
    ]);
    expect(dom.history.at(-1)).toBe("/research/searches/ss_new");
  });

  it("follows each later navigation: another row's edit re-prefills; leaving ?edit= returns to a new search", async () => {
    await mount("/research?edit=ss_zero#find-similar"); // a full load still works
    expect(heading()).toBe("Edit this search");
    expect(nameInput()!.value).toBe("Harbor fulfillment plants (Fixture)");

    await act(async () => dom.navigate("/research?edit=ss_other#find-similar"));
    await settle();
    expect(heading()).toBe("Edit this search");
    expect(nameInput()!.value).toBe("Ridge snack plants (Fixture)");
    expect(queryInput().value).toBe("Snack makers packing bags into cases");
    expect(referenceSelect().value).toBe("brf_7");
    expect(dom.document.activeElement).toBe(nameInput());

    // The Research tab (or Back) to plain /research: no longer an edit.
    await act(async () => dom.navigate("/research"));
    await settle();
    expect(heading()).toBe("Find similar plants");
    expect(nameInput()).toBeUndefined();
    expect(queryInput().value).toBe("");
    expect(posts()).toEqual([]);
  });

  it("a soft navigation to ?reference=<briefId> preselects the reference and focuses the form", async () => {
    await mount("/research");
    await act(async () => dom.navigate("/research?reference=brf_7#find-similar"));
    await settle();
    expect(heading()).toBe("Find similar plants");
    expect(referenceSelect().value).toBe("brf_7");
    expect(dom.document.activeElement).toBe(queryInput());
  });

  it("the edit name field holds the API's limit (SEARCH_NAME_MAX), not a longer one", async () => {
    await mount("/research?edit=ss_zero#find-similar");
    expect(nameInput()!.getAttribute("maxlength")).toBe(String(SEARCH_NAME_MAX));
  });
});
