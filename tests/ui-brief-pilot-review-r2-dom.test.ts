/**
 * Pilot review fixes, round 2 (UI-BRIEF), finding 18 driven like a rep would: Route details → Retire must put focus
 * inside the confirmation that replaces the pressed button, and a failed change must give focus back to the button
 * that sent it. Mounted with react-dom/client in node against the minimal fake DOM (tests/helpers/fakeDom.ts).
 * Fixtures only: no app server, no ./data, no network (fetch is a stub), no browser.
 *
 * The fake DOM never moves focus when a node is removed, so "focus is not on <body>" alone proves nothing here: each
 * check asserts that the focused element is still in the document AND is the expected control.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The DOM must exist before react-dom/client is imported (it checks once, at import time).
const dom = await vi.hoisted(async () => {
  const { installFakeDom, FakeElement } = await import("./helpers/fakeDom");
  const d = installFakeDom("http://localhost/facilities/fac_x");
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

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { RouteView } from "../src/lib/api-types";
import { ContactsRoutes } from "../src/components/facility/ContactsRoutes";
import { FakeEvent, type FakeElement } from "./helpers/fakeDom";
import { facilityDetail, route } from "./ui-brief-render-fixtures";

let root: Root;
let container: FakeElement;
let requests: { method: string; path: string; body: unknown }[] = [];
let patchFails = false;
/** While set, the PATCH waits for it: the test can look at the page while the change is in flight (busy). */
let gate: Promise<void> | null = null;
let release: () => void = () => {};

const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url.pathname, body });
  if (method === "PATCH" && url.pathname.startsWith("/api/routes/")) {
    if (gate) await gate;
    if (patchFails) return new Response(JSON.stringify({ error: "Route update failed (test)" }), { status: 500, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(route(url.pathname.split("/").pop()!, { status: "retired", retiredReason: "manual" })), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: "Not found (test)" }), { status: 404, headers: { "content-type": "application/json" } });
});

async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount(r: RouteView) {
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => root.render(createElement(ContactsRoutes, { detail: facilityDetail({ routes: [r], contacts: [] }), onReplace: () => {}, onChanged: () => {} })));
}

/** A rep's press: the browser focuses the button, then fires the click. */
async function press(el: FakeElement) {
  await act(async () => {
    el.focus();
    el.dispatchEvent(new FakeEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function openDetails() {
  await act(async () => {
    routeDetails().setAttribute("open", "");
    routeDetails().dispatchEvent(new FakeEvent("toggle"));
  });
}

const routeDetails = () => container.querySelector("details[data-field=route-details]")!;
const buttonNamed = (label: string) => routeDetails().querySelectorAll("button").find((b) => b.textContent.replace(/\s+/g, " ").trim() === label);
/** The focused element, only when it is still in the document (a removed node cannot hold focus in a browser). */
const focused = () => (dom.document.body.contains(dom.document.activeElement) ? dom.document.activeElement : null);
/** What a browser does that the fake DOM does not: a focused control that is disabled or removed loses focus to <body>. */
function browserFocusFixup() {
  const a = dom.document.activeElement;
  if (a !== dom.document.body && (!dom.document.body.contains(a) || a.hasAttribute("disabled"))) dom.document.activeElement = dom.document.body;
}
/** Hold the next PATCH in flight until the returned function is called. */
function holdPatch(): () => Promise<void> {
  gate = new Promise<void>((r) => (release = r));
  return async () => {
    release();
    gate = null;
    await settle();
  };
}

const line = (over: Partial<RouteView> = {}) => route("rt_line", { routeType: "company_line", basis: "published", label: "Company number (site footer)", ...over });

beforeEach(() => {
  requests = [];
  patchFails = false;
  gate = null;
  fetchStub.mockClear();
  vi.stubGlobal("fetch", fetchStub);
  dom.document.activeElement = dom.document.body;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.parentNode?.removeChild(container);
  vi.unstubAllGlobals();
});

describe("finding 18 (round 2): focus never falls to <body> while retiring or restoring a route", () => {
  it("pressing Retire moves focus into the confirmation: its first control, the 'Why' choice", async () => {
    await mount(line());
    await openDetails();
    const retire = buttonNamed("Retire")!;
    await press(retire);
    browserFocusFixup();
    expect(buttonNamed("Retire route")).toBeTruthy();
    // The pressed button is gone with the action row.
    expect(dom.document.body.contains(retire)).toBe(false);
    const box = buttonNamed("Retire route")!.parentElement!;
    expect(focused()).toBe(box.querySelector("select"));
    expect(box.contains(focused())).toBe(true);
    expect(routeDetails().hasAttribute("open")).toBe(true);
  });

  it("pressing Restore on a disconnected number (restores it for everyone) focuses 'Restore number'", async () => {
    await mount(line({ status: "retired", retiredReason: "disconnected", retiredAt: "2026-11-18T12:00:00.000Z", callable: false }));
    await openDetails();
    await press(buttonNamed("Restore")!);
    browserFocusFixup();
    expect(focused()).toBe(buttonNamed("Restore number"));
    expect(requests).toEqual([]);
  });

  it("a failed Retire route keeps the confirmation open, shows the error and returns focus to Retire route", async () => {
    patchFails = true;
    await mount(line());
    await openDetails();
    await press(buttonNamed("Retire")!);
    const finish = holdPatch();
    await press(buttonNamed("Retire route")!);
    // In flight: the pressed button is disabled, so the browser takes focus off it.
    expect(buttonNamed("Retire route")!.hasAttribute("disabled")).toBe(true);
    browserFocusFixup();
    expect(focused()).toBe(dom.document.body);
    await finish();
    expect(requests.map((r) => r.method)).toEqual(["PATCH"]);
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Route update failed (test)");
    const submit = buttonNamed("Retire route")!;
    expect(submit.hasAttribute("disabled")).toBe(false);
    expect(focused()).toBe(submit);
    expect(routeDetails().hasAttribute("open")).toBe(true);
  });

  it("a failed Restore with no confirmation step returns focus to Restore", async () => {
    patchFails = true;
    await mount(line({ status: "retired", retiredReason: "manual", retiredAt: "2026-11-18T12:00:00.000Z", callable: false }));
    await openDetails();
    const finish = holdPatch();
    await press(buttonNamed("Restore")!);
    expect(buttonNamed("Restore")!.hasAttribute("disabled")).toBe(true);
    browserFocusFixup();
    expect(focused()).toBe(dom.document.body);
    await finish();
    expect(requests.map((r) => r.method)).toEqual(["PATCH"]);
    const restore = buttonNamed("Restore")!;
    expect(restore.hasAttribute("disabled")).toBe(false);
    expect(focused()).toBe(restore);
  });
});
