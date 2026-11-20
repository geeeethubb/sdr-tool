/**
 * Pilot review fixes, round 1 (UI-BRIEF), driven like a rep would: findings 18 and 19 mounted with react-dom/client in
 * node against the minimal fake DOM (tests/helpers/fakeDom.ts). Fixtures only: no app server, no ./data, no network
 * (fetch is a stub), no browser.
 *
 * - 18: Route details → Retire → Cancel keeps the disclosure the rep opened open and puts focus back on Retire; a saved
 *   Retire keeps it open with focus on its summary (never on <body>).
 * - 19: following a claim on one page (the brief: address = claim 1) and then opening another page (the facility
 *   record: fit = claim 1, address = claim 2) never shows that page a "Back to <claim>" for the same excerpt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The DOM must exist before react-dom/client is imported (it checks once, at import time).
const dom = await vi.hoisted(async () => {
  const { installFakeDom, FakeElement } = await import("./helpers/fakeDom");
  const d = installFakeDom("http://localhost/research/briefs/brf_fixture");
  // <details>.open reflects the attribute, as in the browser (React writes the attribute; onToggle reads the property).
  Object.defineProperty(FakeElement.prototype, "open", {
    configurable: true,
    get(this: InstanceType<typeof FakeElement>) {
      return this.hasAttribute("open");
    },
    set(this: InstanceType<typeof FakeElement>, v: boolean) {
      if (v) this.setAttribute("open", "");
      else this.removeAttribute("open");
    },
  });
  // hashTarget checks `instanceof HTMLDetailsElement`; nothing in the fake DOM is one, so it opens nothing itself.
  (globalThis as Record<string, unknown>).HTMLDetailsElement ??= class {};
  return d;
});

vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: ({ href, children, ...rest }: { href: string; children?: unknown } & Record<string, unknown>) => React.createElement("a", { href, ...rest }, children as never),
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EvidenceView, RouteView } from "../src/lib/api-types";
import { ContactsRoutes } from "../src/components/facility/ContactsRoutes";
import { ClaimAttribution, GroupedEvidence, SourceIndexProvider } from "../src/components/research/Evidence";
import { sourceIndex } from "../src/lib/client/sources";
import { FakeEvent, type FakeElement } from "./helpers/fakeDom";
import { facilityDetail, route } from "./ui-brief-render-fixtures";

let root: Root;
let container: FakeElement;
let requests: { method: string; path: string; body: unknown }[] = [];

const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url.pathname, body });
  if (method === "PATCH" && url.pathname.startsWith("/api/routes/")) {
    return new Response(JSON.stringify(route(url.pathname.split("/").pop()!, { status: "retired", retiredReason: "manual" })), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: "Not found (test)" }), { status: 404, headers: { "content-type": "application/json" } });
});

/** Let fetches resolve and React commit (and run effects). */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount(el: ReactElement) {
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => root.render(el));
}

async function click(el: FakeElement) {
  await act(async () => {
    el.dispatchEvent(new FakeEvent("click", { bubbles: true, cancelable: true }));
  });
}

/** What the browser does when the rep clicks a <summary>: flip `open`, then fire "toggle" on the <details>. */
async function toggle(details: FakeElement, open: boolean) {
  await act(async () => {
    if (open) details.setAttribute("open", "");
    else details.removeAttribute("open");
    details.dispatchEvent(new FakeEvent("toggle"));
  });
}

const buttonNamed = (scope: FakeElement, label: string) => scope.querySelectorAll("button").find((b) => b.textContent.replace(/\s+/g, " ").trim() === label);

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

/* ------------------------------------------------------------------ */
/* 18                                                                   */
/* ------------------------------------------------------------------ */

describe("finding 18: Route details keeps the rep's disclosure open and focus inside it", () => {
  const line = (over: Partial<RouteView> = {}) => route("rt_line", { routeType: "company_line", basis: "published", label: "Company number (site footer)", ...over });
  const detail = (r: RouteView) => facilityDetail({ routes: [r], contacts: [] });
  const routeDetails = () => container.querySelector("details[data-field=route-details]")!;

  it("Retire, then Cancel: the panel the rep opened stays open, with the citation and Retire; focus is back on Retire", async () => {
    let reloads = 0;
    await mount(createElement(ContactsRoutes, { detail: detail(line()), onReplace: () => {}, onChanged: () => void reloads++ }));
    expect(routeDetails().hasAttribute("open")).toBe(false);

    await toggle(routeDetails(), true);
    await click(buttonNamed(routeDetails(), "Retire")!);
    expect(buttonNamed(routeDetails(), "Retire route")).toBeTruthy();
    expect(routeDetails().hasAttribute("open")).toBe(true);

    await click(buttonNamed(routeDetails(), "Cancel")!);
    await settle();
    expect(routeDetails().hasAttribute("open")).toBe(true);
    expect(routeDetails().textContent).toContain("A general company number");
    const retire = buttonNamed(routeDetails(), "Retire");
    expect(retire).toBeTruthy();
    expect(dom.document.activeElement).toBe(retire);
    expect(requests).toEqual([]);
    expect(reloads).toBe(0);
  });

  it("a saved Retire keeps it open and focuses its summary (the control that survives the reload), not <body>", async () => {
    let reloads = 0;
    await mount(createElement(ContactsRoutes, { detail: detail(line()), onReplace: () => {}, onChanged: () => void reloads++ }));
    await toggle(routeDetails(), true);
    await click(buttonNamed(routeDetails(), "Retire")!);
    await click(buttonNamed(routeDetails(), "Retire route")!);
    await settle();
    expect(requests).toEqual([{ method: "PATCH", path: "/api/routes/rt_line", body: { status: "retired", reason: "manual" } }]);
    expect(reloads).toBe(1);
    expect(routeDetails().hasAttribute("open")).toBe(true);
    expect(dom.document.activeElement).toBe(routeDetails().querySelector("summary"));

    // The reload brings the retired route: the same row, still open, now offering Restore.
    await act(async () => root.render(createElement(ContactsRoutes, { detail: detail(line({ status: "retired", retiredReason: "manual", retiredAt: "2026-11-19T12:00:00.000Z", callable: false })), onReplace: () => {}, onChanged: () => {} })));
    expect(routeDetails().hasAttribute("open")).toBe(true);
    expect(buttonNamed(routeDetails(), "Restore")).toBeTruthy();
  });

  it("only the rep closes it", async () => {
    await mount(createElement(ContactsRoutes, { detail: detail(line()), onReplace: () => {}, onChanged: () => {} }));
    await toggle(routeDetails(), true);
    await toggle(routeDetails(), false);
    expect(routeDetails().hasAttribute("open")).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* 19                                                                   */
/* ------------------------------------------------------------------ */

/** A page with claim attributions (claim number → evidence row) over its own evidence index, like a brief or a record. */
function Page({ evidence, claims }: { evidence: EvidenceView[]; claims: { id: number; evidenceId: string; label: string }[] }) {
  const index = sourceIndex(evidence);
  return createElement(SourceIndexProvider, {
    index,
    children: [
      ...claims.map((c) => createElement("p", { key: c.id, "data-claim": c.id }, createElement(ClaimAttribution, { evidenceIds: [c.evidenceId], claimId: c.id, claimLabel: c.label }))),
      createElement(GroupedEvidence, { key: "evidence", evidence, index, collapsedSources: true }),
    ],
  });
}
// Two different page components, as two routes are: navigating from one to the other unmounts the first.
function BriefPage(p: { evidence: EvidenceView[] }) {
  return createElement(Page, { evidence: p.evidence, claims: [{ id: 1, evidenceId: "e_addr", label: "707 W. Tower Avenue" }] });
}
function FacilityPage(p: { evidence: EvidenceView[] }) {
  return createElement(Page, {
    evidence: p.evidence,
    claims: [
      { id: 1, evidenceId: "e_eq1", label: "Baking and mixing documented here in 2022." },
      { id: 2, evidenceId: "e_addr", label: "707 W. Tower Avenue" },
    ],
  });
}

describe("finding 19: 'Back to <claim>' never follows the rep to another page", () => {
  const evidence = facilityDetail().evidence;
  const backLinks = () => container.querySelectorAll("a[data-field=back-to-claim]").map((a) => ({ href: a.getAttribute("href"), text: a.textContent }));

  it("on the brief, following the address attribution offers Back to the address (#claim-1) at its excerpt", async () => {
    await mount(createElement(BriefPage, { evidence }));
    expect(backLinks()).toEqual([]);
    await click(container.querySelector("a[data-field=claim-attribution]")!);
    expect(dom.window.location.hash).toBe("#ex-e_addr");
    expect(backLinks()).toEqual([{ href: "#claim-1", text: "Back to 707 W. Tower Avenue" }]);
    expect(container.querySelector("#ex-e_addr")!.querySelector("a[data-field=back-to-claim]")).toBeTruthy();
  });

  it("then on the facility record (client navigation), the same excerpt offers nothing: #claim-1 there is the fit", async () => {
    await mount(createElement(BriefPage, { evidence }));
    await click(container.querySelector("a[data-field=claim-attribution]")!);
    expect(backLinks()).toHaveLength(1);

    dom.navigate("/facilities/fac_x?from=search:ss_snack");
    await act(async () => root.render(createElement(FacilityPage, { evidence })));
    expect(container.querySelector("#ex-e_addr")).toBeTruthy();
    expect(container.querySelector("#claim-1")!.getAttribute("href")).toBe("#ex-e_eq1");
    expect(backLinks()).toEqual([]);

    // Following a claim on this page works on its own terms.
    await click(container.querySelector("#claim-2")!);
    expect(backLinks()).toEqual([{ href: "#claim-2", text: "Back to 707 W. Tower Avenue" }]);
  });

  it("a fresh mount of the brief after leaving it starts with no Back link either", async () => {
    await mount(createElement(BriefPage, { evidence }));
    await click(container.querySelector("a[data-field=claim-attribution]")!);
    await act(async () => root.render(createElement(FacilityPage, { evidence })));
    await act(async () => root.render(createElement(BriefPage, { evidence })));
    expect(backLinks()).toEqual([]);
  });
});
