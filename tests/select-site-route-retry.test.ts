/**
 * POST /api/briefs/[id]/select-site retries a site choice once after a transient database failure (a lost Turso
 * connection, a write lock Turso took back after its 5 s limit, a busy database) and never retries anything else.
 * selectBriefSite is mocked: its own behaviour is covered in tests/company-research.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const select = vi.fn();

vi.mock("@/lib/server", () => ({ appDb: () => ({}) }));
vi.mock("@/lib/research/company", () => {
  class BriefSelectionError extends Error {
    constructor(
      public status: 400 | 404,
      message: string,
    ) {
      super(message);
      this.name = "BriefSelectionError";
    }
  }
  return { BriefSelectionError, selectBriefSite: (...a: unknown[]) => select(...a) };
});

const { POST } = await import("@/app/api/briefs/[id]/select-site/route");
const { BriefSelectionError } = (await import("@/lib/research/company")) as unknown as {
  BriefSelectionError: new (status: 400 | 404, message: string) => Error;
};

const TIMEOUT = 'Hrana(Api("SQLite error: cannot rollback - no transaction is active"))';

function post(): Promise<Response> {
  const req = new Request("http://localhost/api/briefs/brief_1/select-site", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ facilityId: "fac_1" }),
  });
  return POST(req, { params: Promise.resolve({ id: "brief_1" }) });
}

let errors: unknown[][] = [];
const origError = console.error;
beforeEach(() => {
  select.mockReset();
  errors = [];
  console.error = (...a: unknown[]) => void errors.push(a);
});
afterEach(() => {
  console.error = origError;
});

describe("select-site route retry", () => {
  it("retries once after a transient database failure and returns the saved brief", async () => {
    select.mockImplementationOnce(() => {
      throw new Error(TIMEOUT);
    });
    select.mockImplementationOnce(() => ({ id: "brief_1", status: "ready", facilityId: "fac_1" }));
    const res = await post();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("ready");
    expect(select).toHaveBeenCalledTimes(2);
    expect(errors.some((a) => String(a[0]).includes("retrying once"))).toBe(true);
  });

  it("answers 503 'busy' (not the generic 500) when the retry fails the same way", async () => {
    select.mockImplementation(() => {
      throw new Error(TIMEOUT);
    });
    const res = await post();
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; code: string };
    expect(body.code).toBe("busy");
    expect(body.error).toMatch(/may not have been selected/);
    expect(select).toHaveBeenCalledTimes(2);
  });

  it("never retries a validation error or an ordinary bug", async () => {
    select.mockImplementation(() => {
      throw new BriefSelectionError(400, "That facility is not one of this brief's candidate sites");
    });
    const bad = await post();
    expect(bad.status).toBe(400);
    expect(select).toHaveBeenCalledTimes(1);

    select.mockReset();
    select.mockImplementation(() => {
      throw new TypeError("x is not a function");
    });
    const bug = await post();
    expect(bug.status).toBe(500);
    expect(((await bug.json()) as { code: string }).code).toBe("internal");
    expect(select).toHaveBeenCalledTimes(1);
  });
});
