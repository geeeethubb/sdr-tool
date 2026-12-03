/**
 * Research a company's optional "Plant city or address" field: an empty field sends exactly { query } (the
 * single-field request), a filled one adds `location` (held to the route's limit, COMPANY_LOCATION_MAX =
 * LOCATION_MAX), and /research?company=<name>#research-company — the brief's "Not one of these?" — prefills the name
 * and lands on the location field, on a full load and on a same-page soft navigation.
 *
 * Mounted with react-dom/client in node against the minimal fake DOM (tests/helpers/fakeDom.ts), with canned API
 * answers. TEST DATA only: no app server, no ./data, no network, no browser.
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
import { COMPANY_LOCATION_MAX, COMPANY_QUERY_MAX, ResearchCompanyTool, locationProblem, researchBody } from "../src/components/research/ResearchTools";
import { LOCATION_HELP, LOCATION_MAX, researchRequestInput } from "../src/lib/research/queryLocation";
import { PLANT_LOCATION_LABEL, PLANT_LOCATION_PLACEHOLDER } from "../src/lib/client/vocabulary";
import { FakeEvent, type FakeElement, type FakeInput } from "./helpers/fakeDom";

let requests: { method: string; path: string; body: unknown }[] = [];
/** A canned answer for POST /api/research instead of the 202 (the route's 400 for a location). */
let researchReply: { status: number; json: unknown } | null = null;

const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url.pathname, body });
  if (method === "POST" && url.pathname === "/api/research" && researchReply) {
    return new Response(JSON.stringify(researchReply.json), { status: researchReply.status, headers: { "content-type": "application/json" } });
  }
  const json =
    method === "POST" && url.pathname === "/api/research"
      ? { runId: "run_co", status: "queued" }
      : url.pathname === "/api/runs/run_co"
        ? { id: "run_co", status: "succeeded", savedSearchId: null, outputBriefId: "brf_new", statusReason: null, lastError: null, canRetry: false }
        : { error: "Not found (test)" };
  const status = "error" in json ? 404 : method === "POST" ? 202 : 200;
  return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
});

let root: Root;
let container: FakeElement;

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
    root.render(createElement(ResearchCompanyTool, { setupLine: null }));
  });
  await settle();
}

const section = () => container.querySelector("section#research-company")!;
const inputs = () => section().descendants().filter((e) => e.localName === "input") as FakeInput[];
const nameInput = () => inputs()[0];
const locationInput = () => inputs().find((e) => e.id.endsWith("-loc"))!;

async function enter(input: FakeInput, value: string) {
  (input as FakeInput & { type: string }).type = "text";
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new FakeEvent("input", { bubbles: true }));
  });
}

async function submit() {
  const form = section().querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new FakeEvent("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

const posts = () => requests.filter((r) => r.method === "POST");

beforeEach(() => {
  requests = [];
  researchReply = null;
  fetchStub.mockClear();
  vi.stubGlobal("fetch", fetchStub);
  dom.document.activeElement = dom.document.body;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.parentNode?.removeChild(container);
  vi.unstubAllGlobals();
});

describe("Research a company: the plant location field", () => {
  it("is labeled, optional, after the name, and held to the route's limit", async () => {
    await mount("/research");
    expect(COMPANY_LOCATION_MAX).toBe(LOCATION_MAX);
    expect(inputs()).toHaveLength(2);
    const loc = locationInput();
    expect(loc).toBe(inputs()[1]);
    expect(loc.getAttribute("maxlength")).toBe(String(COMPANY_LOCATION_MAX));
    expect(loc.getAttribute("placeholder")).toBe(PLANT_LOCATION_PLACEHOLDER);
    const label = section().descendants().find((e) => e.localName === "label" && e.getAttribute("for") === loc.id)!;
    expect(label.textContent).toBe(PLANT_LOCATION_LABEL);
  });

  it("an empty location sends exactly { query }, as before", async () => {
    await mount("/research");
    await enter(nameInput(), "  Harbor Packers   (Fixture) ");
    await submit();
    expect(posts()).toEqual([{ method: "POST", path: "/api/research", body: { query: "Harbor Packers (Fixture)" } }]);
  });

  it("a filled location is sent with the name", async () => {
    await mount("/research");
    await enter(nameInput(), "Harbor Packers (Fixture)");
    await enter(locationInput(), " 1350 Munger Rd,  Bartlett, IL ");
    await submit();
    expect(posts()[0].body).toEqual({ query: "Harbor Packers (Fixture)", location: "1350 Munger Rd, Bartlett, IL" });
  });

  it("researchBody clips both fields to their limits and drops an empty location", () => {
    const long = "Bartlett ".repeat(40);
    const body = researchBody("x".repeat(COMPANY_QUERY_MAX + 20), long);
    expect(body.query.length).toBe(COMPANY_QUERY_MAX);
    expect(body.location!.length).toBeLessThanOrEqual(COMPANY_LOCATION_MAX);
    expect(researchBody("Acme", "   ")).toEqual({ query: "Acme" });
  });

  it("?company= prefills the name and lands on the location field (full load)", async () => {
    await mount("/research?company=Harbor%20Packers%20(Fixture)#research-company");
    expect(nameInput().value).toBe("Harbor Packers (Fixture)");
    expect(locationInput().getAttribute("data-first-field")).toBe("true");
    expect(dom.document.activeElement).toBe(locationInput());
  });

  it("an unreadable location is the location field's error: aria-invalid, described by the message, focused; nothing is sent", async () => {
    await mount("/research");
    await enter(nameInput(), "Harbor Packers (Fixture)");
    await enter(locationInput(), "Chicago suburbs");
    await submit();
    expect(posts()).toEqual([]);
    const loc = locationInput();
    expect(loc.getAttribute("aria-invalid")).toBe("true");
    const describedBy = loc.getAttribute("aria-describedby")!;
    expect(describedBy).toBeTruthy();
    const message = section().descendants().find((e) => e.id === describedBy)!;
    expect(message.textContent).toBe(LOCATION_HELP);
    // The name field is fine and is not marked.
    expect(nameInput().getAttribute("aria-invalid")).toBeNull();
    expect(nameInput().getAttribute("aria-describedby")).toBeNull();
    expect(dom.document.activeElement).toBe(loc);
    // Fixed and sent again: the error goes away.
    await enter(loc, "Bartlett,Ill.");
    await submit();
    expect(posts()).toHaveLength(1);
    expect(locationInput().getAttribute("aria-invalid")).toBeNull();
  });

  it("the route's 400 for the location marks the location field, not the name, and focuses it", async () => {
    researchReply = { status: 400, json: { error: LOCATION_HELP, code: "validation", details: { field: "location" } } };
    await mount("/research");
    await enter(nameInput(), "Harbor Packers (Fixture)");
    await enter(locationInput(), "Bartlett, IL");
    await submit();
    expect(posts()).toHaveLength(1);
    const loc = locationInput();
    expect(loc.getAttribute("aria-invalid")).toBe("true");
    expect(section().descendants().find((e) => e.id === loc.getAttribute("aria-describedby"))?.textContent).toBe(LOCATION_HELP);
    expect(nameInput().getAttribute("aria-invalid")).toBeNull();
    expect(dom.document.activeElement).toBe(loc);
  });

  it("a name that is too short marks the name field only", async () => {
    await mount("/research");
    await enter(nameInput(), "x");
    await enter(locationInput(), "Chicago suburbs");
    await submit();
    expect(nameInput().getAttribute("aria-invalid")).toBe("true");
    expect(section().descendants().find((e) => e.id === nameInput().getAttribute("aria-describedby"))?.textContent).toBe("Enter a company name or domain.");
    expect(locationInput().getAttribute("aria-invalid")).toBeNull();
  });

  it("the client's check is the server's: what it refuses the route refuses, what it accepts the route accepts", () => {
    for (const typed of ["Chicago suburbs", "Munger Road", "near the airport by the highway exit ramp", "Bartlett, IL", "Bartlett,Ill.", "the Bartlett plant", "1350 Munger Rd, Bartlett, IL 60103", ""]) {
      const refused = researchRequestInput("Harbor Packers (Fixture)", typed) === null;
      expect(locationProblem(typed) === LOCATION_HELP, typed).toBe(refused);
    }
  });

  it("?company= on a same-page soft navigation prefills and focuses the location field too", async () => {
    await mount("/research");
    expect(nameInput().value).toBe("");
    expect(locationInput().getAttribute("data-first-field")).toBeNull();
    await act(async () => dom.navigate("/research?company=Lakeside%20Foods%20(Fixture)#research-company", "push"));
    await settle();
    expect(nameInput().value).toBe("Lakeside Foods (Fixture)");
    expect(dom.document.activeElement).toBe(locationInput());
  });
});
