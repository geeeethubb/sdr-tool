import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/server", () => ({ appDb: () => holder.db }));
vi.mock("@/lib/research/discovery", () => ({ matchReasonsForFacility: vi.fn(() => []) }));
vi.mock("@/lib/research/company", () => ({ briefSummariesForFacility: vi.fn(() => []) }));

import type { DB } from "@/lib/db";
import type { ApiError, DialResponse, FacilityDetail, FollowUpView, HandoffView, MetricsView, QueueView, RouteView, SaveCallResponse } from "@/lib/api-types";
import * as queueRoute from "@/app/api/queue/route";
import * as blockRoute from "@/app/api/queue/block/route";
import * as skipRoute from "@/app/api/queue/block/[id]/skip/route";
import * as reorderRoute from "@/app/api/queue/block/[id]/reorder/route";
import * as endRoute from "@/app/api/queue/block/[id]/end/route";
import * as callsRoute from "@/app/api/calls/route";
import * as followupsRoute from "@/app/api/followups/route";
import * as facilityRoute from "@/app/api/facilities/[id]/route";
import * as contactsRoute from "@/app/api/facilities/[id]/contacts/route";
import * as routesRoute from "@/app/api/routes/[id]/route";
import * as dncRoute from "@/app/api/organizations/[id]/dnc/route";
import * as dialRoute from "@/app/api/dial/route";
import * as metricsRoute from "@/app/api/metrics/route";
import * as handoffsRoute from "@/app/api/handoffs/route";
import * as handoffRoute from "@/app/api/handoffs/[id]/route";
import * as handoffCsvRoute from "@/app/api/handoffs/[id]/csv/route";
import * as handoffsCsvRoute from "@/app/api/handoffs/csv/route";
import { key, seedCampaign, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;
const prevOverride = process.env.SDR_ALLOW_CLOCK_OVERRIDE;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
  holder.db = db;
  process.env.SDR_ALLOW_CLOCK_OVERRIDE = "1";
});
afterEach(() => cleanup());
afterAll(() => {
  if (prevOverride === undefined) delete process.env.SDR_ALLOW_CLOCK_OVERRIDE;
  else process.env.SDR_ALLOW_CLOCK_OVERRIDE = prevOverride;
});

const NOW_HDR = "2026-11-18T18:30:00.000Z";
const req = (method: string, path: string, body?: unknown, now = NOW_HDR) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", "x-sdr-now": now },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const noCtx = { params: Promise.resolve({}) };

describe("route exports", () => {
  it("every route is nodejs + force-dynamic", () => {
    for (const m of [queueRoute, blockRoute, skipRoute, reorderRoute, endRoute, callsRoute, followupsRoute, facilityRoute, contactsRoute, routesRoute, dncRoute, dialRoute, metricsRoute, handoffsRoute, handoffRoute, handoffCsvRoute, handoffsCsvRoute]) {
      expect(m.runtime).toBe("nodejs");
      expect(m.dynamic).toBe("force-dynamic");
    }
  });
});

describe("calls API", () => {
  it("queue → block → save (201, then 200 duplicate) → skip/reorder/end", async () => {
    const a = seedFacility(db, { name: "Route A", phone: "510-555-0501" });
    const b = seedFacility(db, { name: "Route B", phone: "510-555-0502", city: "Oakland", zip: "94607" });
    const camp = seedCampaign(db, "API", [a.facilityId, b.facilityId]);

    const q0 = (await (await queueRoute.GET(req("GET", `/api/queue?campaignId=${camp}`), noCtx)).json()) as QueueView;
    expect(q0.items.map((i) => i.facilityId)).toEqual([a.facilityId, b.facilityId]);
    expect(q0.block).toBeNull();

    const started = await blockRoute.POST(req("POST", "/api/queue/block", { campaignId: camp }), noCtx);
    expect(started.status).toBe(200);
    const q1 = (await started.json()) as QueueView;
    const blockId = q1.block!.id;
    expect((await (await queueRoute.GET(req("GET", `/api/queue?campaignId=${camp}`), noCtx)).json()).block.id).toBe(blockId);

    const body = { idempotencyKey: key(), facilityId: a.facilityId, campaignId: camp, callBlockId: blockId, routeId: a.routeId, outcome: "voicemail" };
    const r1 = await callsRoute.POST(req("POST", "/api/calls", body), noCtx);
    expect(r1.status).toBe(201);
    const s1 = (await r1.json()) as SaveCallResponse;
    expect(s1.duplicate).toBe(false);
    expect(s1.queue.current?.facilityId).toBe(b.facilityId);
    const r2 = await callsRoute.POST(req("POST", "/api/calls", body), noCtx);
    expect(r2.status).toBe(200);
    const s2 = (await r2.json()) as SaveCallResponse;
    expect(s2.duplicate).toBe(true);
    expect(s2.activity.id).toBe(s1.activity.id);

    const history = (await (await callsRoute.GET(req("GET", `/api/calls?facilityId=${a.facilityId}`), noCtx)).json()) as unknown[];
    expect(history).toHaveLength(1);

    const skipped = (await (await skipRoute.POST(req("POST", `/api/queue/block/${blockId}/skip`, { facilityId: b.facilityId }), ctx(blockId))).json()) as QueueView;
    expect(skipped.current).toBeNull();
    expect(skipped.emptyAction).toMatch(/1 skipped/);
    const unskipped = (await (await skipRoute.POST(req("POST", `/api/queue/block/${blockId}/skip`, { facilityId: b.facilityId, undo: true }), ctx(blockId))).json()) as QueueView;
    expect(unskipped.current?.facilityId).toBe(b.facilityId);
    const reordered = await reorderRoute.POST(req("POST", `/api/queue/block/${blockId}/reorder`, { facilityIds: [b.facilityId] }), ctx(blockId));
    expect(reordered.status).toBe(200);
    const ended = (await (await endRoute.POST(req("POST", `/api/queue/block/${blockId}/end`), ctx(blockId))).json()) as QueueView;
    expect(ended.block).toBeNull();
    const again = await skipRoute.POST(req("POST", `/api/queue/block/${blockId}/skip`, { facilityId: b.facilityId }), ctx(blockId));
    expect(again.status).toBe(409);
    const missing = await endRoute.POST(req("POST", `/api/queue/block/blk_nope/end`), ctx("blk_nope"));
    expect(missing.status).toBe(404);
  });

  it("returns readable 400s for bad saves and bad JSON", async () => {
    const a = seedFacility(db, { name: "Bad Save", phone: "510-555-0510" });
    const res = await callsRoute.POST(req("POST", "/api/calls", { idempotencyKey: key(), facilityId: a.facilityId, outcome: "callback_agreed" }), noCtx);
    expect(res.status).toBe(400);
    const err = (await res.json()) as ApiError;
    expect(err.error).toBe("Add the callback date and time");
    expect(err.code).toBe("validation");
    const bad = await callsRoute.POST(req("POST", "/api/calls", "{not json"), noCtx);
    expect(bad.status).toBe(400);
    const unknownOutcome = await callsRoute.POST(req("POST", "/api/calls", { idempotencyKey: key(), facilityId: a.facilityId, outcome: "hung_up" }), noCtx);
    expect(unknownOutcome.status).toBe(400);
    expect(((await unknownOutcome.json()) as ApiError).error).toBe("Choose an outcome");
    const noFacility = await callsRoute.GET(req("GET", "/api/calls"), noCtx);
    expect(noFacility.status).toBe(400);
  });

  it("honors the x-sdr-now clock override for due callbacks", async () => {
    const a = seedFacility(db, { name: "Clock Plant", phone: "510-555-0520" });
    seedCampaign(db, "Clock", [a.facilityId]);
    await callsRoute.POST(
      req("POST", "/api/calls", {
        idempotencyKey: key(),
        facilityId: a.facilityId,
        routeId: a.routeId,
        outcome: "callback_agreed",
        followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", action: "Call back", contact: "none" },
      }),
      noCtx,
    );
    const before = (await (await queueRoute.GET(req("GET", "/api/queue"), noCtx)).json()) as QueueView;
    expect(before.items).toHaveLength(0);
    expect(before.excluded.futureCallbacks).toHaveLength(1);
    const due = (await (await followupsRoute.GET(req("GET", "/api/followups?status=due", undefined, "2026-11-19T18:00:00.000Z"), noCtx)).json()) as FollowUpView[];
    expect(due).toHaveLength(1);
    const after = (await (await queueRoute.GET(req("GET", "/api/queue?campaignId=all", undefined, "2026-11-19T18:00:00.000Z"), noCtx)).json()) as QueueView;
    expect(after.items[0].shortReason).toBe("Callback · 10:00 AM PT");
    const badStatus = await followupsRoute.GET(req("GET", "/api/followups?status=later"), noCtx);
    expect(badStatus.status).toBe(400);
  });

  it("facility detail, contacts, routes, DNC and dial", async () => {
    const a = seedFacility(db, { name: "Detail Plant", phone: "510-555-0530" });
    expect((await facilityRoute.GET(req("GET", "/api/facilities/fac_nope"), ctx("fac_nope"))).status).toBe(404);
    const d = (await (await facilityRoute.GET(req("GET", `/api/facilities/${a.facilityId}`), ctx(a.facilityId))).json()) as FacilityDetail;
    expect(d.facility.id).toBe(a.facilityId);

    const added = await contactsRoute.POST(req("POST", `/api/facilities/${a.facilityId}/contacts`, { fullName: "Lee", title: "Packaging lead", source: "rep_confirmed" }), ctx(a.facilityId));
    expect(added.status).toBe(200);
    expect(((await added.json()) as FacilityDetail).contacts.map((c) => c.fullName)).toContain("Lee");

    const retired = (await (await routesRoute.PATCH(req("PATCH", `/api/routes/${a.routeId}`, { status: "retired", reason: "manual" }), ctx(a.routeId!))).json()) as RouteView;
    expect(retired.status).toBe("retired");
    const restored = (await (await routesRoute.PATCH(req("PATCH", `/api/routes/${a.routeId}`, { status: "active" }), ctx(a.routeId!))).json()) as RouteView;
    expect(restored.callable).toBe(true);

    const dial = await dialRoute.POST(req("POST", "/api/dial", { facilityId: a.facilityId, routeId: a.routeId, method: "tel_link" }), noCtx);
    expect(dial.status).toBe(201);
    expect(((await dial.json()) as DialResponse).telUri).toBe("tel:+15105550530");

    const dnc = await dncRoute.POST(req("POST", `/api/organizations/${a.orgId}/dnc`, { dnc: true, reason: "Asked" }), ctx(a.orgId));
    expect(await dnc.json()).toEqual({ ok: true, orgId: a.orgId, dnc: true });
    expect((await dialRoute.POST(req("POST", "/api/dial", { facilityId: a.facilityId, routeId: a.routeId, method: "tel_link" }), noCtx)).status).toBe(409);
  });

  it("metrics and handoffs (JSON, PATCH, CSV attachments)", async () => {
    const a = seedFacility(db, { name: "CSV, Plant", phone: "510-555-0540" });
    const saved = (await (
      await callsRoute.POST(
        req("POST", "/api/calls", {
          idempotencyKey: key(),
          facilityId: a.facilityId,
          routeId: a.routeId,
          outcome: "meeting_booked",
          meeting: { startLocal: "2026-12-01T09:00", timezone: "America/Los_Angeles" },
        }),
        noCtx,
      )
    ).json()) as SaveCallResponse;
    const m = (await (await metricsRoute.GET(req("GET", "/api/metrics?from=2026-11-18&to=2026-11-18"), noCtx)).json()) as MetricsView;
    expect(m.completedAttempts).toBe(1);
    expect(m.meetingsBooked).toEqual({ count: 1, denominator: 1, label: "of completed attempts" });
    expect((await metricsRoute.GET(req("GET", "/api/metrics?from=soon"), noCtx)).status).toBe(400);

    const list = (await (await handoffsRoute.GET(req("GET", "/api/handoffs"), noCtx)).json()) as HandoffView[];
    expect(list.map((h) => h.id)).toEqual([saved.handoffId]);
    const patched = await handoffRoute.PATCH(req("PATCH", `/api/handoffs/${saved.handoffId}`, { fields: { painPoints: "Hand case packing" }, status: "reviewed" }), ctx(saved.handoffId!));
    expect(((await patched.json()) as HandoffView).fields.painPoints).toBe("Hand case packing");
    expect((await handoffRoute.GET(req("GET", "/api/handoffs/ho_nope"), ctx("ho_nope"))).status).toBe(404);

    const one = await handoffCsvRoute.GET(req("GET", `/api/handoffs/${saved.handoffId}/csv`), ctx(saved.handoffId!));
    expect(one.status).toBe(200);
    expect(one.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(one.headers.get("content-disposition")).toBe('attachment; filename="formic-handoff-csv-plant-2026-11-18.csv"');
    const text = await one.text();
    expect(text.startsWith("Account name,Site name,")).toBe(true);
    expect(text).toContain('"CSV, Plant"');
    expect(text).toContain("Hand case packing");

    const all = await handoffsCsvRoute.GET(req("GET", "/api/handoffs/csv"), noCtx);
    expect(all.headers.get("content-disposition")).toBe('attachment; filename="formic-handoffs-2026-11-18.csv"');
    expect((await all.text()).trim().split("\r\n")).toHaveLength(2);
  });
});
