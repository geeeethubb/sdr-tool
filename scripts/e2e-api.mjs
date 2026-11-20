// End-to-end acceptance checks through the HTTP API of a production build.
//
//   npm run build && node scripts/e2e-api.mjs [A] [B] [C]      (no argument = all scenarios)
//
// Scenario A (FIXTURE): SEARCH_PROVIDER=fixture — labeled offline test corpus exercising the live code paths.
// Scenario B (NO KEY):  no ANTHROPIC_API_KEY — saved research + pending live work (also with Brave/OpenAI keys set).
// Scenario C (CLAUDE MOCK): ANTHROPIC_API_KEY=test-key + ANTHROPIC_BASE_URL pointing at a local mock of the Anthropic
//   Messages API (scripts/lib/mock-anthropic.mjs), so the app's real @anthropic-ai/sdk client streams hosted web
//   search / web fetch results, citations, pause_turn and errors. Sub-scenarios (fresh databases): no_search, empty,
//   tool_error, auth (bad key), interrupt_then_ok (partial results + retry), pause_turn. The mock serves TEST DATA only
//   (*.fixture.example pages, "(Fixture)" businesses, 555-01xx numbers); the real Anthropic API is never called.
// Each scenario uses its own temporary database; ./data is never touched. Results are written to
// test-results/e2e-api.json. A clock override header (x-sdr-now, enabled only via SDR_ALLOW_CLOCK_OVERRIDE=1 in
// the spawned test server) fast-forwards to a callback's due time.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT, Checks, makeClient, startServer, tempDir, waitFor } from "./lib/server.mjs";
import { MOCK_URLS, executedSearches, startMockAnthropic } from "./lib/mock-anthropic.mjs";
import { MOCK_PAGE_BY_URL } from "./lib/mock-anthropic-pages.mjs";

const results = [];
const only = new Set(process.argv.slice(2).map((a) => a.toUpperCase()));
const want = (s) => only.size === 0 || only.has(s);
const terminal = new Set(["succeeded", "partial", "pending", "blocked", "failed", "needs_selection"]);

async function waitForBatch(api) {
  return waitFor(
    async () => {
      const r = await api("GET", "/api/batch");
      const runs = r.data?.runs ?? [];
      return runs.length === 6 && runs.every((x) => terminal.has(x.status)) ? r.data : null;
    },
    { what: "batch to settle", timeoutMs: 180000 },
  );
}

function nextWeekdayLocal(dayIdx, hour, from = new Date()) {
  // dayIdx: 0=Sun..6=Sat, computed in America/Los_Angeles
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
  for (let i = 1; i <= 8; i++) {
    const d = new Date(from.getTime() + i * 86400000);
    const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
    if (wd === dayIdx) return `${parts.year}-${parts.month}-${parts.day}T${String(hour).padStart(2, "0")}:00`;
  }
  throw new Error("no weekday");
}

/* ------------------------------------------------------------------ */
/* Scenario A: fixture provider                                        */
/* ------------------------------------------------------------------ */
async function scenarioFixture() {
  const c = new Checks("A · fixture provider (labeled offline test corpus)");
  console.log(`\n=== ${c.title} ===`);
  const dir = tempDir("e2e-fixture");
  const dbPath = path.join(dir, "sdr.sqlite");
  const env = { SEARCH_PROVIDER: "fixture" };
  let srv = await startServer({ dbPath, env, label: "fixture-1" });
  let api = makeClient(srv.url);
  const ids = {};
  try {
    // 1. Fresh workspace shows the six defined runs, companies 1–3 in order.
    const ws = await api("GET", "/api/workspace");
    c.ok("fresh workspace flagged", ws.data?.freshWorkspace === true, ws.data);
    const runs0 = ws.data?.batch?.runs ?? [];
    c.ok("six run slots defined", runs0.length === 6 && runs0.every((r) => r.status === "defined"), runs0.map((r) => [r.slot, r.status]));
    c.ok(
      "runs 1–3 are Mary’s Gone Crackers, World Pantry, True Story Foods",
      /mary/i.test(runs0[0]?.label) && /world pantry/i.test(runs0[1]?.label) && /true story/i.test(runs0[2]?.label),
      runs0.map((r) => r.label),
    );
    c.ok("search provider reported as fixture", ws.data?.providers?.search?.provider === "fixture", ws.data?.providers);

    // 2. Launch once; briefs then discovery.
    const launch = await api("POST", "/api/batch/launch");
    c.ok("launch accepted", launch.status < 300, launch);
    const launchTwice = await api("POST", "/api/batch/launch");
    c.ok("second launch is a no-op (still six runs)", (launchTwice.data?.runs ?? []).length === 6, launchTwice.data);
    const batch = await waitForBatch(api);
    const bySlot = Object.fromEntries(batch.runs.map((r) => [r.slot, r]));
    for (const s of [1, 2, 3]) c.ok(`run ${s} brief succeeded`, ["succeeded"].includes(bySlot[s].status) && !!bySlot[s].outputBriefId, bySlot[s]);
    for (const s of [4, 5, 6]) c.ok(`run ${s} discovery succeeded`, bySlot[s].status === "succeeded" && !!bySlot[s].savedSearchId, bySlot[s]);
    const t1 = Math.max(...[1, 2, 3].map((s) => Date.parse(bySlot[s].finishedAt ?? 0)));
    const t2 = Math.min(...[4, 5, 6].map((s) => Date.parse(bySlot[s].startedAt ?? 0)));
    c.ok("discovery started only after the three briefs finished", t2 >= t1, { briefsFinished: t1, discoveryStarted: t2 });

    // 3. Briefs are sourced; discovery queries derive from each brief's operating evidence.
    for (const s of [1, 2, 3]) {
      const b = await api("GET", `/api/briefs/${bySlot[s].outputBriefId}`);
      ids[`brief${s}`] = b.data?.id;
      c.ok(`brief ${s} has sourced evidence`, (b.data?.evidence ?? []).some((e) => e.source?.url), { count: b.data?.evidence?.length });
      c.ok(`brief ${s} has an opener and a key unknown`, !!b.data?.content?.talkTrack?.switchboardOpener && !!b.data?.content?.keyUnknown, b.data?.content?.talkTrack);
    }
    const marys = await api("GET", `/api/briefs/${bySlot[1].outputBriefId}`);
    c.ok("Mary’s brief resolves the Reno, NV plant (nationwide lookup)", marys.data?.city === "Reno" && marys.data?.state === "NV", { city: marys.data?.city, state: marys.data?.state });
    c.ok("Mary’s brief labeled outside the East Bay territory", marys.data?.territoryStatus === "outside", marys.data?.territoryStatus);
    const ts = await api("GET", `/api/briefs/${bySlot[3].outputBriefId}`);
    c.ok("True Story brief resolves Fairfield", ts.data?.city === "Fairfield", ts.data?.city);

    const searches = {};
    for (const s of [4, 5, 6]) {
      const run = await api("GET", `/api/runs/${bySlot[s].id}`);
      const facts = run.data?.criteria?.derivedFrom?.facts ?? [];
      c.ok(`run ${s} criteria derived from its own brief`, run.data?.criteria?.derivedFrom?.briefId === bySlot[s - 3].outputBriefId && facts.length > 0, run.data?.criteria?.derivedFrom);
      c.ok(`run ${s} saved its queries`, (run.data?.queries ?? []).length > 0, run.data?.queries);
      const ss = await api("GET", `/api/searches/${bySlot[s].savedSearchId}`);
      searches[s] = ss.data;
      c.ok(`run ${s} saved search count matches stored results`, ss.data?.resultCount === (ss.data?.results ?? []).length, { count: ss.data?.resultCount, rows: ss.data?.results?.length });
    }
    const names = (s) => (searches[s]?.results ?? []).map((r) => r.facility.name);
    c.ok("Mary’s search finds Bayline Snack Works (Fixture)", names(4).some((n) => /Bayline/i.test(n)), names(4));
    c.ok("World Pantry search finds Estuary Kitting + Harbor Provisions", names(5).some((n) => /Estuary Kitting/i.test(n)) && names(5).some((n) => /Harbor Provisions/i.test(n)), names(5));
    c.ok("True Story search finds Harbor Provisions", names(6).some((n) => /Harbor Provisions/i.test(n)), names(6));
    const all = [...names(4), ...names(5), ...names(6)];
    c.ok("out-of-territory Inland Crackers excluded", !all.some((n) => /Inland Crackers/i.test(n)), all);
    c.ok("city-only Lakeshore Snacks HQ excluded", !all.some((n) => /Lakeshore/i.test(n)), all);
    c.ok("self-match: Mary’s distributor not in Mary’s search", !names(4).some((n) => /mary/i.test(n)), names(4));
    c.ok("alias self-match: WP Logistics not in World Pantry search", !names(5).some((n) => /WP Logistics|World Pantry/i.test(n)), names(5));
    c.ok("brand-only Eastshore Granola is not a facility", !all.some((n) => /Eastshore/i.test(n)), all);
    const inside = [4, 5, 6].flatMap((s) => searches[s]?.results ?? []).every((r) => r.facility.territoryStatus === "inside");
    c.ok("every East Bay result satisfies the configured boundary", inside);

    // 4. Trace one result per nonempty list to its reference brief + local evidence; overlap shares one record.
    for (const s of [4, 5, 6]) {
      const r0 = searches[s]?.results?.[0];
      if (!r0) continue;
      const fd = await api("GET", `/api/facilities/${r0.facility.id}`);
      const reason = (fd.data?.matchReasons ?? []).find((m) => m.searchId === searches[s].id);
      c.ok(`run ${s} result traces to its reference brief`, reason?.referenceBriefId === bySlot[s - 3].outputBriefId, reason);
      c.ok(`run ${s} result has territory evidence and a sourced match`, !!fd.data?.facility?.territory?.evidence && (reason?.evidence ?? []).some((e) => e.source), fd.data?.facility?.territory);
    }
    const harbor5 = searches[5].results.find((r) => /Harbor Provisions/i.test(r.facility.name));
    const harbor6 = searches[6].results.find((r) => /Harbor Provisions/i.test(r.facility.name));
    c.ok("overlapping match is one facility record", harbor5 && harbor6 && harbor5.facility.id === harbor6.facility.id, [harbor5?.facility.id, harbor6?.facility.id]);
    if (harbor5) {
      const fd = await api("GET", `/api/facilities/${harbor5.facility.id}`);
      c.ok("overlapping match keeps both reasons", (fd.data?.matchReasons ?? []).length >= 2, fd.data?.matchReasons?.map((m) => m.searchName));
      ids.harbor = harbor5.facility.id;
    }

    // 5. Campaign: select across lists; the same site twice is added once.
    const camp = await api("POST", "/api/campaigns", { name: "East Bay lookalikes (fixture)" });
    ids.campaign = camp.data?.id;
    const pick = [searches[4].results[0]?.facility.id, harbor5?.facility.id, searches[5].results.find((r) => /Estuary/i.test(r.facility.name))?.facility.id].filter(Boolean);
    const add1 = await api("POST", `/api/campaigns/${ids.campaign}/members`, { facilityIds: pick, fromSearchId: searches[5].id });
    const add2 = await api("POST", `/api/campaigns/${ids.campaign}/members`, { facilityIds: [harbor6?.facility.id].filter(Boolean), fromSearchId: searches[6].id });
    c.ok("selecting the same site twice adds it once", add2.data?.added === 0 && add2.data?.alreadyPresent === 1 && add2.data?.campaign?.members?.length === pick.length, { add1: add1.data?.added, add2: add2.data });

    // 6. Restart: saved progress, no duplicates.
    const before = await api("GET", "/api/workspace");
    await srv.stop();
    srv = await startServer({ dbPath, env, label: "fixture-2" });
    api = makeClient(srv.url);
    const after = await api("GET", "/api/workspace");
    c.ok("after restart: same runs and counts (no duplicates)", after.data?.batch?.runs?.length === 6 && after.data?.counts?.facilities === before.data?.counts?.facilities, { before: before.data?.counts, after: after.data?.counts });
    c.ok("after restart: not a fresh workspace", after.data?.freshWorkspace === false);

    // 7. Retry a single discovery run: other runs untouched, results not duplicated.
    const attemptsBefore = Object.fromEntries((after.data?.batch?.runs ?? []).map((r) => [r.slot, r.attemptCount]));
    const rr = await api("POST", `/api/runs/${bySlot[5].id}/retry`);
    c.ok("retry of a succeeded run is refused or a no-op", rr.status >= 400 || rr.data?.attemptCount === attemptsBefore[5], { status: rr.status, data: rr.data });
    // Force a retryable state via a run that can be retried: use ad-hoc discovery that we then retry.
    const adhoc = await api("POST", "/api/discover", { query: "East Bay co-packers doing variety packs and kitting", kind: "plain" });
    c.ok("ad-hoc discovery accepted", adhoc.status === 202 || adhoc.status === 200, adhoc.data);
    const adhocDone = await waitFor(async () => {
      const r = await api("GET", `/api/runs/${adhoc.data.runId}`);
      return terminal.has(r.data?.status) ? r.data : null;
    }, { what: "ad-hoc discovery" });
    c.ok("ad-hoc discovery saved its query and result set", !!adhocDone.savedSearchId && (adhocDone.queries ?? []).length > 0, adhocDone);
    const batchAfter = await api("GET", "/api/batch");
    const attemptsAfter = Object.fromEntries((batchAfter.data?.runs ?? []).map((r) => [r.slot, r.attemptCount]));
    c.ok("batch runs untouched by other work", JSON.stringify(attemptsBefore) === JSON.stringify(attemptsAfter), { attemptsBefore, attemptsAfter });

    // 8. Call workflow: gatekeeper referral + dated callback in one save, reload, resurface when due.
    const block = await api("POST", "/api/queue/block", { campaignId: ids.campaign });
    const q0 = block.data;
    c.ok("call block started with a current item", !!q0?.current && !!q0?.block?.id, q0?.emptyAction);
    const item = q0.current;
    c.ok("call prep shows route, number, reason, opener", !!item?.route?.phone?.display && !!item?.reason && !!item?.opener && !!item?.shortReason, item);
    const dial = await api("POST", "/api/dial", { facilityId: item.facilityId, routeId: item.route?.routeId, phoneId: item.route?.phone?.id, method: "tel_link" });
    c.ok("dial logged with tel: URI", dial.status < 300 && /^tel:\+1/.test(dial.data?.telUri ?? ""), dial.data);
    const m0 = await api("GET", "/api/metrics");
    c.ok("opening the dialer is not a completed attempt", m0.data?.completedAttempts === 0 && m0.data?.dialsOpened >= 1, m0.data);

    const dueLocal = nextWeekdayLocal(4, 10); // Thursday 10:00 PT
    const key = crypto.randomUUID();
    const save = {
      idempotencyKey: key,
      facilityId: item.facilityId,
      campaignId: ids.campaign,
      callBlockId: q0.block.id,
      contactId: item.contact?.id ?? null,
      routeId: item.route?.routeId ?? null,
      phoneId: item.route?.phone?.id ?? null,
      dialedNumber: item.route?.phone?.e164 ?? null,
      outcome: "gatekeeper",
      answeredBy: "Receptionist",
      notes: "Receptionist said the fulfillment lead owns repeat assortments.",
      learned: "Same assortment runs for several customers.",
      referral: { referrerRole: "Receptionist", askForName: "Dana Example", askForTitle: "Fulfillment lead", reason: "Owns packing for repeat assortments" },
      followUp: { kind: "callback", dueLocal, timezone: "America/Los_Angeles", windowNote: "after 10", action: "Call Dana about repeat assortments", contact: "referred" },
    };
    const s1 = await api("POST", "/api/calls", save);
    c.ok("referral + callback saved in one request", s1.status < 300 && !!s1.data?.activity?.referral && !!s1.data?.followUpId && !!s1.data?.createdContactId, s1.data);
    c.ok("queue advanced to the next call", s1.data?.queue?.current?.facilityId !== item.facilityId, s1.data?.queue?.current?.facilityName);
    const s2 = await api("POST", "/api/calls", save);
    c.ok("retried save returns the original (no duplicate)", s2.data?.duplicate === true && s2.data?.activity?.id === s1.data?.activity?.id, s2.data?.duplicate);
    c.ok("future callback kept out of the active queue", (s1.data?.queue?.items ?? []).every((i) => i.facilityId !== item.facilityId || i.blockState === "done") && (s1.data?.queue?.excluded?.futureCallbacks ?? []).some((f) => f.facilityId === item.facilityId), s1.data?.queue?.excluded?.futureCallbacks);

    await srv.stop();
    srv = await startServer({ dbPath, env, label: "fixture-3" });
    api = makeClient(srv.url);
    const dueNow = new Date(new Date(`${dueLocal}:00-08:00`).getTime() + 5 * 60000).toISOString(); // 10:05 PST (Nov)
    const q1 = await api("GET", `/api/queue?campaignId=${ids.campaign}`, undefined, { "x-sdr-now": dueNow });
    const first = q1.data?.items?.find((i) => i.blockState === "pending") ?? q1.data?.current;
    c.ok("after reload, at due time the callback surfaces first", first?.facilityId === item.facilityId && first?.bucket === "due_callback", { first: first?.facilityName, bucket: first?.bucket, shortReason: first?.shortReason });
    c.ok("callback carries contact, referrer, reason and prior notes", /Dana/.test(first?.contact?.name ?? "") && !!first?.dueFollowUp?.priorNotes && /Receptionist/i.test(first?.dueFollowUp?.referrer ?? first?.referral?.referrer ?? ""), first?.dueFollowUp);
    c.ok("callback short reason shows the due time", /Callback/i.test(first?.shortReason ?? ""), first?.shortReason);

    // 9. Wrong person retires only that pairing; another contact keeps the switchboard.
    const fd = await api("GET", `/api/facilities/${item.facilityId}`);
    const switchboard = (fd.data?.routes ?? []).find((r) => r.phone && r.routeType === "facility_switchboard" && r.status === "active");
    if (switchboard) {
      const add = await api("POST", `/api/facilities/${item.facilityId}/contacts`, { fullName: "Pat Example", title: "Warehouse supervisor", phone: switchboard.phone.e164, routeType: "facility_switchboard", source: "manual" });
      const pat = (add.data?.contacts ?? []).find((x) => x.fullName === "Pat Example");
      const patRoute = pat?.routes?.find((r) => r.phone?.id === switchboard.phone.id);
      const wp = await api("POST", "/api/calls", {
        idempotencyKey: crypto.randomUUID(),
        facilityId: item.facilityId,
        campaignId: ids.campaign,
        contactId: pat?.id,
        routeId: patRoute?.id,
        phoneId: switchboard.phone.id,
        outcome: "gatekeeper",
        wrongPerson: true,
        notes: "Pat no longer works here.",
      });
      const fd2 = await api("GET", `/api/facilities/${item.facilityId}`);
      const patAfter = (fd2.data?.contacts ?? []).find((x) => x.id === pat?.id);
      const danaAfter = (fd2.data?.contacts ?? []).find((x) => /Dana/.test(x.fullName ?? ""));
      c.ok("wrong person retires that contact–number pairing", wp.status < 300 && patAfter?.routes?.every((r) => r.phone?.id !== switchboard.phone.id || r.status === "retired"), patAfter?.routes);
      c.ok("other contacts still use the working switchboard", (danaAfter?.routes ?? []).some((r) => r.callable), danaAfter?.routes);
    } else c.ok("facility has a switchboard route to test pairing retirement", false, fd.data?.routes);

    // 10. Meeting booked -> editable Salesforce handoff with blanks + CSV.
    const callbackItem = first;
    const mt = await api("POST", "/api/calls", {
      idempotencyKey: crypto.randomUUID(),
      facilityId: callbackItem.facilityId,
      campaignId: ids.campaign,
      contactId: callbackItem.contact?.id ?? null,
      routeId: callbackItem.route?.routeId ?? null,
      phoneId: callbackItem.route?.phone?.id ?? null,
      outcome: "meeting_booked",
      completesFollowUpId: callbackItem.dueFollowUp?.id ?? null,
      notes: "Dana wants to see a kitting cell.",
      meeting: { startLocal: nextWeekdayLocal(2, 14), timezone: "America/Los_Angeles", territoryRep: "", automationInterest: "Variety-pack kitting" },
    }, { "x-sdr-now": dueNow });
    c.ok("meeting booked creates a handoff", mt.status < 300 && !!mt.data?.handoffId, mt.data);
    if (mt.data?.handoffId) {
      const h = await api("GET", `/api/handoffs/${mt.data.handoffId}`);
      c.ok("handoff leaves unknown fields blank", h.data?.fields?.confirmedShifts === "" && h.data?.fields?.painPoints === "" && h.data?.fields?.automationInterest === "Variety-pack kitting", h.data?.fields);
      const p = await api("PATCH", `/api/handoffs/${mt.data.handoffId}`, { fields: { painPoints: "Manual kitting during peak" }, status: "reviewed" });
      c.ok("handoff is editable", p.data?.fields?.painPoints === "Manual kitting during peak" && p.data?.status === "reviewed", p.data?.fields);
      const csv = await fetch(`${srv.url}/api/handoffs/${mt.data.handoffId}/csv`);
      const csvText = await csv.text();
      c.ok("handoff CSV export", csv.status === 200 && /text\/csv/.test(csv.headers.get("content-type") ?? "") && /Manual kitting during peak/.test(csvText), csvText.slice(0, 200));
    }
    const fu = await api("GET", "/api/followups?status=open", undefined, { "x-sdr-now": dueNow });
    c.ok("completed callback no longer open", !(fu.data ?? []).some((f) => f.id === callbackItem.dueFollowUp?.id), fu.data);
    const m1 = await api("GET", "/api/metrics");
    c.ok(
      "metrics: attempts, reached, next step counted once per call",
      m1.data?.completedAttempts === 3 && m1.data?.reachedPerson?.count === 3 && m1.data?.openedNextStep?.count === 2 && m1.data?.openedNextStep?.denominator === 3,
      m1.data,
    );
  } catch (e) {
    c.ok("scenario completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    await srv.stop();
  }
  results.push({ scenario: c.title, results: c.results });
}

/* ------------------------------------------------------------------ */
/* Scenario B: no provider                                             */
/* ------------------------------------------------------------------ */
async function scenarioNoKey() {
  const c = new Checks("B · no ANTHROPIC_API_KEY (saved research, live work pending)");
  console.log(`\n=== ${c.title} ===`);
  const dir = tempDir("e2e-nokey");
  const dbPath = path.join(dir, "sdr.sqlite");
  const env = {}; // startServer: ANTHROPIC_API_KEY "", no ANTHROPIC_BASE_URL, no Brave/OpenAI keys
  const srv = await startServer({ dbPath, env, label: "nokey" });
  const api = makeClient(srv.url);
  try {
    const ws = await api("GET", "/api/workspace");
    const ps = ws.data?.providers?.search;
    c.ok("missing provider is exposed as ANTHROPIC_API_KEY", ps?.configured === false && ps?.provider === "none" && /ANTHROPIC_API_KEY/.test(ps?.missing ?? ""), ws.data?.providers);
    c.ok("provider status never mentions Brave or OpenAI", !/brave|openai/i.test(JSON.stringify(ws.data?.providers ?? {})), ws.data?.providers);
    await api("POST", "/api/batch/launch");
    const batch = await waitForBatch(api);
    const bySlot = Object.fromEntries(batch.runs.map((r) => [r.slot, r]));
    for (const s of [1, 2, 3]) {
      c.ok(`run ${s} pending live research with saved brief`, bySlot[s].status === "pending" && bySlot[s].hasSavedOutput && !!bySlot[s].outputBriefId, bySlot[s]);
      c.ok(`run ${s} Setup needed reason names ANTHROPIC_API_KEY`, /ANTHROPIC_API_KEY/.test(bySlot[s].statusReason ?? "") && !/brave/i.test(bySlot[s].statusReason ?? ""), bySlot[s].statusReason);
      const b = await api("GET", `/api/briefs/${bySlot[s].outputBriefId}`);
      c.ok(`saved brief ${s} labeled saved with its original date`, b.data?.provenance === "saved" && /^2026-11-18/.test(b.data?.asOf ?? ""), { provenance: b.data?.provenance, asOf: b.data?.asOf });
    }
    for (const s of [4, 5, 6]) c.ok(`run ${s} distinguishes saved results from pending live search`, ["partial", "pending", "blocked"].includes(bySlot[s].status) && !!bySlot[s].statusReason, bySlot[s]);
    const marysSearch = bySlot[4].savedSearchId ? await api("GET", `/api/searches/${bySlot[4].savedSearchId}`) : null;
    const n4 = (marysSearch?.data?.results ?? []).map((r) => r.facility.name);
    c.ok("offline Mary’s search finds saved Firebrand + TCHO only", n4.some((n) => /Firebrand/.test(n)) && n4.some((n) => /TCHO/.test(n)) && !n4.some((n) => /Peerless|McLaughlin|Almanac/.test(n)), n4);
    for (const s of [5, 6]) {
      if (!bySlot[s].savedSearchId) continue;
      const ss = await api("GET", `/api/searches/${bySlot[s].savedSearchId}`);
      c.ok(`run ${s} empty saved list explains what was searched`, ss.data?.resultCount === 0 && !!ss.data?.searchedSummary && !!ss.data?.territory, { count: ss.data?.resultCount, summary: ss.data?.searchedSummary });
    }
    // A saved, sourced phone route is still callable.
    const searches = await api("GET", "/api/searches");
    const recs = (searches.data ?? []).find((s) => s.inputKind === "saved_records");
    c.ok("saved demo records kept as a separate labeled list", !!recs && recs.isDemo === true, recs);
    const recView = await api("GET", `/api/searches/${recs.id}`);
    const peerless = recView.data?.results?.find((r) => /Peerless/.test(r.facility.name));
    c.ok("saved Peerless record has a callable published phone", peerless?.facility?.callable === true && /763-1763/.test(peerless?.facility?.bestPhone?.display ?? ""), peerless?.facility);
    const camp = await api("POST", "/api/campaigns", { name: "Saved records" });
    await api("POST", `/api/campaigns/${camp.data.id}/members`, { facilityIds: recView.data.results.map((r) => r.facility.id), fromSearchId: recs.id });
    const q = await api("POST", "/api/queue/block", { campaignId: camp.data.id });
    const callable = (q.data?.items ?? []).map((i) => i.facilityName);
    c.ok("saved routes enter the queue", callable.some((n) => /Peerless/.test(n)), callable);
    c.ok("queue items carry a one-sentence reason", (q.data?.items ?? []).every((i) => i.reason && i.shortReason), q.data?.items?.map((i) => i.shortReason));

    // Retry exactly one discovery run; every other run keeps its attempt count and outputs.
    const before = Object.fromEntries(batch.runs.map((r) => [r.slot, [r.attemptCount, r.outputBriefId, r.savedSearchId]]));
    const retry = await api("POST", `/api/runs/${bySlot[5].id}/retry`);
    c.ok("a pending discovery run can be retried on its own", retry.status < 300, retry.data);
    const settled = await waitForBatch(api);
    const after = Object.fromEntries(settled.runs.map((r) => [r.slot, [r.attemptCount, r.outputBriefId, r.savedSearchId]]));
    c.ok("retry touched only that run", [1, 2, 3, 4, 6].every((s) => JSON.stringify(before[s]) === JSON.stringify(after[s])) && after[5][0] === before[5][0] + 1, { before, after });
    c.ok("retry kept the same saved search (no duplicate list)", after[5][2] === before[5][2], { before: before[5], after: after[5] });
    const searches2 = await api("GET", "/api/searches");
    c.ok("no duplicate saved searches after retry", (searches2.data ?? []).length === (searches.data ?? []).length, { before: searches.data?.length, after: searches2.data?.length });
  } catch (e) {
    c.ok("scenario completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    await srv.stop();
  }
  results.push({ scenario: c.title, results: c.results });
}

/* ------------------------------------------------------------------ */
/* Scenario B2: other providers' keys never stand in for Anthropic     */
/* ------------------------------------------------------------------ */
async function scenarioOtherKeysOnly(mock) {
  const c = new Checks("B2 · BRAVE_API_KEY + OPENAI_API_KEY set, no ANTHROPIC_API_KEY (still Setup needed)");
  console.log(`\n=== ${c.title} ===`);
  mock.reset();
  const dbPath = path.join(tempDir("e2e-otherkeys"), "sdr.sqlite");
  // Base URLs point at the mock so any call the app made with these keys would be recorded.
  const env = { BRAVE_API_KEY: "test-key", OPENAI_API_KEY: "test-key", OPENAI_BASE_URL: mock.url, ANTHROPIC_BASE_URL: mock.url };
  const srv = await startServer({ dbPath, env, label: "otherkeys" });
  const leaks = [];
  const api = guardedClient(srv.url, leaks);
  try {
    const ws = await api("GET", "/api/workspace");
    const ps = ws.data?.providers?.search;
    c.ok("research reported Not configured / missing ANTHROPIC_API_KEY", ps?.provider === "none" && ps?.configured === false && /ANTHROPIC_API_KEY/.test(ps?.missing ?? ""), ps);
    await api("POST", "/api/batch/launch");
    const batch = await waitForBatch(api);
    const bySlot = Object.fromEntries(batch.runs.map((r) => [r.slot, r]));
    for (const s of [1, 2, 3]) c.ok(`run ${s} pending (Setup needed) with ANTHROPIC_API_KEY wording`, bySlot[s].status === "pending" && /ANTHROPIC_API_KEY/.test(bySlot[s].statusReason ?? ""), bySlot[s]);
    for (const s of [4, 5, 6]) c.ok(`run ${s} did not run a live search`, ["partial", "pending", "blocked"].includes(bySlot[s].status) && bySlot[s].mode !== "live", bySlot[s]);
    c.ok("no request reached any model API", mock.requests().length === 0, mock.requests().map((r) => r.path));
    c.ok("no response or server log contains the test key", leaks.length === 0 && !srv.log().includes("test-key"), leaks);
  } catch (e) {
    c.ok("scenario completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    await srv.stop();
  }
  results.push({ scenario: c.title, results: c.results });
}

/* ------------------------------------------------------------------ */
/* Scenario C: Claude through the mock Anthropic API                   */
/* ------------------------------------------------------------------ */
const U = MOCK_URLS;
const DISCOVERY_JOB = { 4: "discovery:snack", 5: "discovery:fulfillment", 6: "discovery:protein" };
const COMPANY_JOB = { 1: "company:marys", 2: "company:worldpantry", 3: "company:truestory" };
const SECRET_VALUES = ["test-key", "bad-key"];

/** API client that records every response whose body contains a key value. */
function guardedClient(base, leaks) {
  const call = makeClient(base);
  return async (method, p, body, headers) => {
    const r = await call(method, p, body, headers);
    const text = typeof r.data === "string" ? r.data : JSON.stringify(r.data ?? "");
    for (const s of SECRET_VALUES) if (text.includes(s)) leaks.push(`${method} ${p} contains "${s}"`);
    return r;
  };
}

const squish = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** The mock page a source URL points at (the PDF variant shares the Reno page text). */
function mockPageText(url) {
  if (!url) return null;
  if (url === U.marysPdf) return MOCK_PAGE_BY_URL.get(U.marys)?.text ?? null;
  return MOCK_PAGE_BY_URL.get(url)?.text ?? MOCK_PAGE_BY_URL.get(url.replace(/\/+$/, ""))?.text ?? MOCK_PAGE_BY_URL.get(`${url.replace(/\/+$/, "")}/`)?.text ?? null;
}
const verbatimIn = (url, quote) => {
  const t = mockPageText(url);
  return !!t && !!quote && squish(t).includes(squish(quote));
};
const sameSet = (a, b) => a.length === b.length && [...new Set(a)].every((x) => b.includes(x)) && [...new Set(b)].every((x) => a.includes(x));

/** Local wall time in America/Los_Angeles ("YYYY-MM-DDTHH:mm") → UTC ISO. */
function laToUtc(local) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (const off of ["-07:00", "-08:00"]) {
    const d = new Date(`${local}:00${off}`);
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    if (`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}` === local) return d.toISOString();
  }
  return new Date(`${local}:00-08:00`).toISOString();
}

async function waitForRun(api, id, { minAttempt = 0 } = {}) {
  return waitFor(
    async () => {
      const r = await api("GET", `/api/runs/${id}`);
      return terminal.has(r.data?.status) && (r.data?.attemptCount ?? 0) >= minAttempt ? r.data : null;
    },
    { what: `run ${id}`, timeoutMs: 180000 },
  );
}

/** Start a server on a fresh database with the mock as the Anthropic API. */
async function claudeServer(mock, label, extraEnv = {}) {
  const dbPath = path.join(tempDir(`e2e-${label}`), "sdr.sqlite");
  const env = { ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: mock.url, ...extraEnv };
  const srv = await startServer({ dbPath, env, label });
  return { srv, dbPath, env };
}

async function launchBatch(api) {
  await api("POST", "/api/batch/launch");
  const batch = await waitForBatch(api);
  return Object.fromEntries(batch.runs.map((r) => [r.slot, r]));
}

async function scenarioClaude(mock) {
  const c = new Checks("C · Claude web research via the mock Anthropic API (real SDK, SSE)");
  console.log(`\n=== ${c.title} ===`);
  mock.reset();
  const leaks = [];
  const logs = [];
  let { srv, dbPath, env } = await claudeServer(mock, "claude");
  let api = guardedClient(srv.url, leaks);
  try {
    // 1. Provider status: Claude, default model, no key in the response.
    const ws = await api("GET", "/api/workspace");
    const ps = ws.data?.providers?.search;
    c.ok("providers.search is claude with model claude-opus-5-5", ps?.provider === "claude" && ps?.configured === true && ps?.model === "claude-opus-5-5", ps);
    c.ok("no setup error before any run", !ps?.lastSetupError, ps?.lastSetupError);

    // 2. Batch: briefs then discovery, all live.
    const bySlot = await launchBatch(api);
    const reqs = mock.requests();
    for (const s of [1, 2, 3]) {
      const r = bySlot[s];
      c.ok(`run ${s} brief succeeded live via Claude`, r.status === "succeeded" && r.mode === "live" && /claude/i.test(r.provider ?? "") && !!r.outputBriefId, r);
      const executed = executedSearches(reqs, COMPANY_JOB[s]);
      c.ok(`run ${s} queries are searches Claude actually ran`, (r.queries ?? []).length > 0 && r.queries.every((q) => executed.includes(q)), { queries: r.queries, executed });
    }
    for (const s of [4, 5, 6]) c.ok(`run ${s} discovery succeeded live`, bySlot[s].status === "succeeded" && bySlot[s].mode === "live" && !!bySlot[s].savedSearchId, bySlot[s]);

    // 3. Briefs: live provenance, sourced evidence with retrieval dates, exact quotes, strict attribution.
    for (const s of [1, 2, 3]) {
      const b = (await api("GET", `/api/briefs/${bySlot[s].outputBriefId}`)).data;
      const live = (b?.evidence ?? []).filter((e) => e.provenance === "live");
      c.ok(`brief ${s} is live with sourced evidence on fixture pages`, b?.provenance === "live" && live.some((e) => e.source?.url && /\.fixture\.example\//.test(e.source.url) && e.source.retrievedAt), { provenance: b?.provenance, live: live.length });
      const quoted = live.filter((e) => e.quote && mockPageText(e.source?.url));
      const notVerbatim = quoted.filter((e) => !verbatimIn(e.source.url, e.quote));
      c.ok(`brief ${s} evidence quotes are verbatim source text`, quoted.length > 0 && notVerbatim.length === 0, notVerbatim.slice(0, 3).map((e) => [e.field, e.quote, e.source?.url]));
      c.ok(`brief ${s} has an opener and a key unknown`, !!b?.content?.talkTrack?.switchboardOpener && !!b?.content?.keyUnknown, b?.content?.talkTrack);
    }
    const marys = (await api("GET", `/api/briefs/${bySlot[1].outputBriefId}`)).data;
    c.ok("Mary’s brief: Reno, NV plant, outside the territory (benchmark)", marys?.city === "Reno" && marys?.state === "NV" && marys?.territoryStatus === "outside", { city: marys?.city, state: marys?.state, territory: marys?.territoryStatus });
    const wp = (await api("GET", `/api/briefs/${bySlot[2].outputBriefId}`)).data;
    const wpTags = (wp?.content?.worthDiscussing?.tags ?? []).map((t) => t.value).join(" ");
    c.ok("World Pantry brief does not claim the client's tea as its product", !/\btea\b/i.test(wpTags) && !/\btea\b/i.test(wp?.content?.site?.whatHappensHere?.text ?? ""), { tags: wpTags, what: wp?.content?.site?.whatHappensHere });
    const ts = (await api("GET", `/api/briefs/${bySlot[3].outputBriefId}`)).data;
    c.ok("True Story brief resolves the Fairfield plant", ts?.city === "Fairfield", ts?.city);

    // 4. Discovery: the run's queries are exactly the searches the mock executed; results match the fixture rules.
    const searches = {};
    for (const s of [4, 5, 6]) {
      const run = (await api("GET", `/api/runs/${bySlot[s].id}`)).data;
      const executed = executedSearches(mock.requests(), DISCOVERY_JOB[s]);
      c.ok(`run ${s} queries are the searches Claude executed`, executed.length > 0 && sameSet(run?.queries ?? [], executed), { queries: run?.queries, executed });
      c.ok(`run ${s} criteria derived from its own brief`, run?.criteria?.derivedFrom?.briefId === bySlot[s - 3].outputBriefId, run?.criteria?.derivedFrom);
      searches[s] = (await api("GET", `/api/searches/${bySlot[s].savedSearchId}`)).data;
      c.ok(`run ${s} saved search is live and its count matches its rows`, searches[s]?.provenance === "live" && searches[s]?.resultCount === (searches[s]?.results ?? []).length, { provenance: searches[s]?.provenance, count: searches[s]?.resultCount });
    }
    const names = (s) => (searches[s]?.results ?? []).map((r) => r.facility.name);
    c.ok("Mary’s search finds Bayline Snack Works (Fixture)", names(4).some((n) => /Bayline/i.test(n)), names(4));
    c.ok("World Pantry search finds Estuary Kitting + Harbor Provisions", names(5).some((n) => /Estuary Kitting/i.test(n)) && names(5).some((n) => /Harbor Provisions/i.test(n)), names(5));
    c.ok("True Story search finds Harbor Provisions", names(6).some((n) => /Harbor Provisions/i.test(n)), names(6));
    const all = [...names(4), ...names(5), ...names(6)];
    c.ok("territory filter: Fresno plant and city-only HQ excluded", !all.some((n) => /Inland Crackers|Lakeshore/i.test(n)), all);
    c.ok("self-match and alias self-match excluded", !names(4).some((n) => /mary/i.test(n)) && !names(5).some((n) => /WP Logistics|World Pantry/i.test(n)), { 4: names(4), 5: names(5) });
    c.ok("brand-only shop and no-match control excluded", !all.some((n) => /Eastshore|Westside/i.test(n)), all);
    const results4to6 = [4, 5, 6].flatMap((s) => searches[s]?.results ?? []);
    c.ok("every match is inside the territory by its facility address", results4to6.length > 0 && results4to6.every((r) => r.facility.territoryStatus === "inside"), results4to6.map((r) => [r.facility.name, r.facility.territoryStatus]));

    // 5. What Nick sees per match: facility, operator, address + source, what happens + source, reason, who, question.
    const unsourced = results4to6.filter(
      (r) => !(r.addressClaim?.source?.url && r.addressClaim.source.retrievedAt && r.whatHappens?.source?.url && r.whatHappens.source.retrievedAt),
    );
    c.ok("every match cites a source + retrieval date beside its address and its activity", unsourced.length === 0, unsourced.map((r) => [r.facility.name, r.addressClaim, r.whatHappens]));
    const badQuotes = results4to6.flatMap((r) => [r.addressClaim, r.whatHappens]).filter((cl) => cl?.quote && mockPageText(cl.source?.url) && !verbatimIn(cl.source.url, cl.quote));
    c.ok("match quotes are verbatim source text", badQuotes.length === 0, badQuotes);
    const bay = searches[4]?.results?.find((r) => /Bayline/i.test(r.facility.name));
    c.ok(
      "Bayline match: address from its own page",
      /1200 Embarcadero Fixture Way/.test(bay?.addressClaim?.text ?? "") && bay?.addressClaim?.source?.url === U.bayline,
      bay?.addressClaim,
    );
    c.ok("Bayline match: what happens there, sourced", !!bay?.whatHappens?.text && bay?.whatHappens?.source?.url === U.bayline && /bag|case|cracker|pretzel/i.test(bay.whatHappens.text), bay?.whatHappens);
    c.ok("Bayline match: one reason, who to ask for, one short opening question", !!bay?.matchReason && !!bay?.askFor && /\?$/.test(bay?.openingQuestion ?? "") && (bay.openingQuestion.match(/\?/g) ?? []).length === 1 && bay.openingQuestion.length <= 200, {
      reason: bay?.matchReason,
      askFor: bay?.askFor,
      openingQuestion: bay?.openingQuestion,
    });
    c.ok("every match names the facility and who to ask for", results4to6.every((r) => !!r.facility.name && !!r.askFor && !!r.openingQuestion && !!r.matchReason), results4to6.map((r) => [r.facility.name, r.askFor, r.openingQuestion]));
    const h5 = searches[5]?.results?.find((r) => /Harbor Provisions/i.test(r.facility.name));
    const h6 = searches[6]?.results?.find((r) => /Harbor Provisions/i.test(r.facility.name));
    c.ok("facility found from two seeds is one record", !!h5 && !!h6 && h5.facility.id === h6.facility.id, [h5?.facility.id, h6?.facility.id]);

    // 6. The requests the app sent: model, streaming, hosted tools with max_uses, no continuation problems.
    const rs = mock.requests();
    const bad = rs.filter((r) => {
      const ws_ = r.tools?.find((t) => t.name === "web_search");
      const wf = r.tools?.find((t) => t.name === "web_fetch");
      return !(r.status === 200 && r.model === "claude-opus-5-5" && r.stream === true && r.apiKeyPresent && ws_?.type === "web_search_20260209" && Number.isInteger(ws_.max_uses) && ws_.max_uses > 0 && wf?.type === "web_fetch_20260209" && Number.isInteger(wf.max_uses));
    });
    c.ok("every request: claude-opus-5-5, streamed, web_search/web_fetch 20260209 with max_uses", rs.length >= 6 && bad.length === 0, bad.slice(0, 3));
    const jobs = [...new Set(rs.map((r) => r.jobKey))];
    c.ok("one research job per seed and per discovery search", ["company:marys", "company:worldpantry", "company:truestory", ...Object.values(DISCOVERY_JOB)].every((k) => jobs.includes(k)), jobs);

    // 7. Call workflow on a mock-Claude-discovered facility: referral + dated callback, restart, due-time resurfacing.
    const camp = (await api("POST", "/api/campaigns", { name: "Claude mock lookalikes (test data)" })).data;
    await api("POST", `/api/campaigns/${camp.id}/members`, { facilityIds: [bay?.facility.id].filter(Boolean), fromSearchId: searches[4]?.id });
    const q0 = (await api("POST", "/api/queue/block", { campaignId: camp.id })).data;
    const item = q0?.current;
    c.ok("Claude-discovered facility enters the queue with a published switchboard", item?.facilityId === bay?.facility.id && item?.route?.routeType === "facility_switchboard" && /555-0101/.test(item?.route?.phone?.display ?? ""), item?.route);
    const dueLocal = nextWeekdayLocal(4, 10);
    const save = {
      idempotencyKey: crypto.randomUUID(),
      facilityId: item?.facilityId,
      campaignId: camp.id,
      callBlockId: q0?.block?.id,
      contactId: item?.contact?.id ?? null,
      routeId: item?.route?.routeId ?? null,
      phoneId: item?.route?.phone?.id ?? null,
      dialedNumber: item?.route?.phone?.e164 ?? null,
      outcome: "gatekeeper",
      answeredBy: "Receptionist",
      notes: "Receptionist said the plant manager owns the bagging-to-case step.",
      learned: "Cases are packed by hand at the end of the line.",
      referral: { referrerRole: "Receptionist", askForName: "Dana Example", askForTitle: "Plant manager", reason: "Owns end-of-line packing" },
      followUp: { kind: "callback", dueLocal, timezone: "America/Los_Angeles", windowNote: "after 10", action: "Call Dana about end-of-line packing", contact: "referred" },
    };
    const s1 = (await api("POST", "/api/calls", save)).data;
    c.ok("gatekeeper + referral + dated callback saved in one request", !!s1?.activity?.referral && !!s1?.followUpId && !!s1?.createdContactId, s1);
    const s2 = (await api("POST", "/api/calls", save)).data;
    c.ok("retried save is not duplicated", s2?.duplicate === true && s2?.activity?.id === s1?.activity?.id, s2?.duplicate);

    logs.push(srv.log());
    await srv.stop();
    srv = await startServer({ dbPath, env, label: "claude-2" });
    api = guardedClient(srv.url, leaks);
    const dueNow = new Date(new Date(laToUtc(dueLocal)).getTime() + 5 * 60000).toISOString();
    const q1 = (await api("GET", `/api/queue?campaignId=${camp.id}`, undefined, { "x-sdr-now": dueNow })).data;
    const first = q1?.items?.find((i) => i.blockState === "pending") ?? q1?.current;
    c.ok("after restart, at due time the callback is first", first?.facilityId === item?.facilityId && first?.bucket === "due_callback", { first: first?.facilityName, bucket: first?.bucket });
    c.ok("callback carries the referred contact, referrer and prior notes", /Dana/.test(first?.contact?.name ?? "") && /Receptionist/i.test(first?.dueFollowUp?.referrer ?? first?.referral?.referrer ?? "") && /plant manager/i.test(first?.dueFollowUp?.priorNotes ?? ""), first?.dueFollowUp);
    c.ok("referral route is labeled as a referral on the same switchboard, not a direct line", first?.route?.routeType === "referral" && first?.route?.phone?.e164 === item?.route?.phone?.e164, first?.route);
  } catch (e) {
    c.ok("scenario completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    logs.push(srv.log());
    await srv.stop();
  }
  c.ok("no response body contains the API key", leaks.length === 0, leaks);
  c.ok("no server log contains the API key", logs.every((l) => !l.includes("test-key")), logs.map((l) => l.length));
  results.push({ scenario: c.title, results: c.results });
}

/** One Claude sub-scenario on a fresh database. `body(c, api, bySlot, ctx)` adds checks. */
async function claudeSub(mock, title, label, scenario, body, extraEnv = {}) {
  const c = new Checks(`C · ${title}`);
  console.log(`\n=== ${c.title} ===`);
  mock.reset();
  if (scenario) mock.setScenario(scenario);
  const leaks = [];
  const { srv } = await claudeServer(mock, label, extraEnv);
  const api = guardedClient(srv.url, leaks);
  try {
    const bySlot = await launchBatch(api);
    await body(c, api, bySlot, { srv, mock });
  } catch (e) {
    c.ok("scenario completed without exceptions", false, String(e?.stack ?? e));
  } finally {
    await srv.stop();
  }
  c.ok("no response or server log contains the API key", leaks.length === 0 && !SECRET_VALUES.some((s) => srv.log().includes(s)), leaks);
  results.push({ scenario: c.title, results: c.results });
}

const NOT_ZERO_MATCHES = /\b0 (matches|results|facilities)\b|\bno matches\b|found no (matching )?facilities/i;

/** A company-research run started by hand while the mock fails company jobs: expect failed + Retry. */
async function adHocCompanyFails(c, api, mock, scenario, label) {
  mock.setScenario({ scenario, scope: "company" });
  const before = mock.requests().length;
  const started = await api("POST", "/api/research", { query: "Mary's Gone Crackers" });
  const run = started.data?.runId ? await waitForRun(api, started.data.runId) : null;
  const reached = mock.requests().slice(before).some((r) => r.jobKind === "company");
  c.ok(`${label}: a company job ran against Claude`, reached, mock.requests().slice(before).map((r) => r.jobKey));
  c.ok(`${label}: company research failed with Retry (not Setup needed, not a brief from prose)`, run?.status === "failed" && run?.canRetry === true && !!run?.statusReason, run && { status: run.status, reason: run.statusReason });
}

async function scenarioClaudeSubs(mock) {
  await claudeSub(mock, "no_search (Claude answered without searching)", "nosearch", { scenario: "no_search", scope: "discovery" }, async (c, api, bySlot) => {
    for (const s of [1, 2, 3]) c.ok(`run ${s} brief succeeded`, bySlot[s].status === "succeeded", bySlot[s]);
    for (const s of [4, 5, 6]) {
      const r = bySlot[s];
      c.ok(`run ${s} failed with Retry, not "0 matches"`, r.status === "failed" && r.canRetry && !!r.statusReason && !NOT_ZERO_MATCHES.test(r.statusReason), r);
      if (r.savedSearchId) {
        const ss = (await api("GET", `/api/searches/${r.savedSearchId}`)).data;
        c.ok(`run ${s} saved list is not presented as a finished search`, ss?.status !== "succeeded", { status: ss?.status, count: ss?.resultCount });
      }
    }
    await adHocCompanyFails(c, api, mock, "no_search", "no_search");
  });

  await claudeSub(mock, "empty (searches ran, nothing found)", "empty", { scenario: "empty" }, async (c, api, bySlot) => {
    for (const s of [1, 2, 3]) c.ok(`run ${s} brief succeeded`, bySlot[s].status === "succeeded", bySlot[s]);
    const zeros = [];
    for (const s of [4, 5, 6]) {
      const r = bySlot[s];
      const ss = r.savedSearchId ? (await api("GET", `/api/searches/${r.savedSearchId}`)).data : null;
      const executed = executedSearches(mock.requests(), DISCOVERY_JOB[s]);
      // Stored records (saved research) can still match; nothing may come from the empty web results.
      const fromWeb = (ss?.results ?? []).filter((x) => /\.fixture\.example\//.test(`${x.addressClaim?.source?.url ?? ""} ${x.whatHappens?.source?.url ?? ""}`));
      c.ok(`run ${s} succeeded after the searches ran`, r.status === "succeeded" && ss?.status === "succeeded" && executed.length > 0 && sameSet(r.queries ?? [], executed), { status: r.status, ss: ss?.status, queries: r.queries, executed });
      c.ok(`run ${s} lists nothing from the empty web results`, fromWeb.length === 0, fromWeb.map((x) => x.facility.name));
      if (r.resultCount === 0) {
        zeros.push(s);
        c.ok(`run ${s} shows 0 matches with what was searched`, ss?.resultCount === 0 && /search/i.test(ss?.searchedSummary ?? ""), { count: ss?.resultCount, summary: ss?.searchedSummary });
      }
    }
    c.ok("a real 0-match result appears after a successful search", zeros.length > 0, zeros);
  });

  await claudeSub(mock, "tool_error (web search rate-limited inside HTTP 200)", "toolerror", { scenario: "tool_error", scope: "discovery" }, async (c, api, bySlot) => {
    for (const s of [1, 2, 3]) c.ok(`run ${s} brief succeeded`, bySlot[s].status === "succeeded", bySlot[s]);
    for (const s of [4, 5, 6]) {
      const r = bySlot[s];
      c.ok(`run ${s} failed with Retry, not "0 matches"`, r.status === "failed" && r.canRetry && !NOT_ZERO_MATCHES.test(r.statusReason ?? ""), r);
    }
    await adHocCompanyFails(c, api, mock, "tool_error", "tool_error");
  });

  await claudeSub(
    mock,
    "auth (ANTHROPIC_API_KEY rejected → Setup needed)",
    "auth",
    null,
    async (c, api, bySlot, { mock: m }) => {
      for (const s of [1, 2, 3]) {
        const r = bySlot[s];
        c.ok(`run ${s} pending (Setup needed) with the rejection message`, r.status === "pending" && /reject|ANTHROPIC_API_KEY/i.test(r.statusReason ?? "") && r.hasSavedOutput, r);
      }
      for (const s of [4, 5, 6]) c.ok(`run ${s} not shown as a finished live search`, ["pending", "partial", "blocked"].includes(bySlot[s].status) && bySlot[s].mode !== "live", bySlot[s]);
      const ws = (await api("GET", "/api/workspace")).data;
      const ps = ws?.providers?.search;
      c.ok("providers.search.lastSetupError names the rejected key", ps?.provider === "claude" && /reject|ANTHROPIC_API_KEY/i.test(ps?.lastSetupError?.message ?? "") && !!ps?.lastSetupError?.at, ps);
      const rs = m.requests();
      c.ok("the API saw only 401s and no retry storm", rs.length > 0 && rs.length <= 12 && rs.every((r) => r.status === 401), rs.map((r) => r.status));
    },
    { ANTHROPIC_API_KEY: "bad-key" },
  );

  await claudeSub(mock, "interrupt_then_ok (partial results kept, retry completes without duplicates)", "interrupt", { scenario: "interrupt_then_ok", only: "discovery:fulfillment" }, async (c, api, bySlot, { mock: m }) => {
    for (const s of [1, 2, 3, 4, 6]) c.ok(`run ${s} succeeded`, bySlot[s].status === "succeeded", bySlot[s]);
    const r5 = bySlot[5];
    c.ok("run 5 failed with Retry after the interruption", r5.status === "failed" && r5.canRetry && !!r5.statusReason && !NOT_ZERO_MATCHES.test(r5.statusReason), r5);
    const attempt1 = m.requests().filter((r) => r.jobKey === "discovery:fulfillment" && r.attemptNo === 1);
    c.ok("mock: paused partial response, then 529 on the continuation and each SDK retry", attempt1[0]?.stopReason === "pause_turn" && attempt1.slice(1).length >= 1 && attempt1.slice(1).every((r) => r.status === 529 && r.continuation?.problems?.length === 0), attempt1.map((r) => [r.status, r.stopReason]));
    const ss1 = r5.savedSearchId ? (await api("GET", `/api/searches/${r5.savedSearchId}`)).data : null;
    const estuary1 = ss1?.results?.find((r) => /Estuary Kitting/i.test(r.facility.name));
    c.ok("partial results kept (Estuary Kitting from the first search)", !!estuary1, ss1 && { status: ss1.status, names: ss1.results?.map((r) => r.facility.name) });
    const searchesBefore = (await api("GET", "/api/searches")).data ?? [];

    const retry = await api("POST", `/api/runs/${r5.id}/retry`);
    c.ok("retry accepted", retry.status < 300, retry.data);
    const after = await waitForRun(api, r5.id, { minAttempt: r5.attemptCount + 1 });
    c.ok("retry succeeded", after?.status === "succeeded", after && { status: after.status, reason: after.statusReason });
    c.ok("retry kept the same saved search", after?.savedSearchId === r5.savedSearchId, [r5.savedSearchId, after?.savedSearchId]);
    const executed2 = executedSearches(m.requests(), "discovery:fulfillment", 2);
    c.ok("retry's queries are the searches of the new attempt", sameSet(after?.queries ?? [], executed2), { queries: after?.queries, executed2 });
    const searchesAfter = (await api("GET", "/api/searches")).data ?? [];
    c.ok("no duplicate saved searches", searchesAfter.length === searchesBefore.length, { before: searchesBefore.length, after: searchesAfter.length });
    const ss2 = (await api("GET", `/api/searches/${after?.savedSearchId}`)).data;
    const ids = (ss2?.results ?? []).map((r) => r.facility.id);
    const names = (ss2?.results ?? []).map((r) => r.facility.name);
    c.ok("no duplicate results or facilities in the list", new Set(ids).size === ids.length && new Set(names).size === names.length && ss2?.resultCount === ids.length, names);
    const estuary2 = ss2?.results?.find((r) => /Estuary Kitting/i.test(r.facility.name));
    c.ok("the partial match is the same facility record after retry", !!estuary2 && estuary2.facility.id === estuary1?.facility.id, [estuary1?.facility.id, estuary2?.facility.id]);
    c.ok("retry's full turn keeps both World Pantry lookalikes (Estuary + Harbor)", names.some((n) => /Harbor Provisions/i.test(n)) && names.some((n) => /Estuary Kitting/i.test(n)), names);
    const det = (await api("GET", `/api/runs/${r5.id}`)).data;
    const a1 = det?.attempts?.find((a) => a.attemptNo === r5.attemptCount);
    c.ok("the failed attempt kept the searches it ran", a1?.status === "failed" && (a1.queries ?? []).length >= 1, det?.attempts);
    // Across every saved list, one facility name maps to one record.
    const byName = new Map();
    for (const s of searchesAfter) {
      const v = (await api("GET", `/api/searches/${s.id}`)).data;
      for (const r of v?.results ?? []) byName.set(r.facility.name, new Set([...(byName.get(r.facility.name) ?? []), r.facility.id]));
    }
    const dupes = [...byName].filter(([, set]) => set.size > 1).map(([n]) => n);
    c.ok("no facility duplicated across saved searches", dupes.length === 0, dupes);
  });

  await claudeSub(mock, "pause_turn (continuations resend the paused turn unchanged)", "pause", { scenario: "pause_turn" }, async (c, api, bySlot, { mock: m }) => {
    for (const s of [1, 2, 3, 4, 5, 6]) c.ok(`run ${s} succeeded across a pause_turn continuation`, bySlot[s].status === "succeeded", bySlot[s]);
    const rs = m.requests();
    const conts = rs.filter((r) => r.fresh === false);
    c.ok("every job paused once and was continued", ["company:marys", "company:worldpantry", "company:truestory", ...Object.values(DISCOVERY_JOB)].every((k) => rs.some((r) => r.jobKey === k && r.fresh && r.stopReason === "pause_turn") && conts.some((r) => r.jobKey === k && r.status === 200 && r.stopReason === "end_turn")), rs.map((r) => [r.jobKey, r.fresh, r.status, r.stopReason]));
    c.ok("continuations carry the assistant content and no extra user message", conts.length > 0 && conts.every((r) => r.continuation?.assistantMessages >= 1 && r.continuation.extraUserMessage === false && r.continuation.problems.length === 0), conts.map((r) => r.continuation));
    const ss4 = (await api("GET", `/api/searches/${bySlot[4].savedSearchId}`)).data;
    c.ok("results gathered across both responses (Bayline found)", (ss4?.results ?? []).some((r) => /Bayline/i.test(r.facility.name)), ss4?.results?.map((r) => r.facility.name));
  });
}

let mock = null;
try {
  if (want("A")) await scenarioFixture();
  if (want("B")) await scenarioNoKey();
  if (want("B") || want("C")) mock = await startMockAnthropic();
  if (want("B")) await scenarioOtherKeysOnly(mock);
  if (want("C")) {
    await scenarioClaude(mock);
    await scenarioClaudeSubs(mock);
  }
} finally {
  await mock?.close();
}
fs.mkdirSync(path.join(ROOT, "test-results"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "test-results", "e2e-api.json"), JSON.stringify(results, null, 2));
const failed = results.flatMap((r) => r.results.filter((x) => !x.pass).map((x) => `${r.scenario} :: ${x.name}`));
const total = results.reduce((n, r) => n + r.results.length, 0);
console.log(`\n${total - failed.length}/${total} checks passed`);
if (failed.length) {
  console.log("Failed:\n- " + failed.join("\n- "));
  process.exit(1);
}
