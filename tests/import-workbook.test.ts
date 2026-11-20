import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { openDb, type DB } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { facilityCard, routeViews } from "@/lib/read";
import { findOrganization, upsertFacility, upsertOrganization } from "@/lib/repo";
import { commitImport, previewImport } from "@/lib/crm";
import type { ImportPreview } from "@/lib/api-types";

let db: DB;
let file: string;

beforeEach(() => {
  file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  db = openDb(file);
});

afterEach(() => {
  db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
});

const NOW = new Date("2026-11-18T18:00:00.000Z");

/* ------------------------------------------------------------------ */
/* Fictional fixtures                                                  */
/* ------------------------------------------------------------------ */

interface Seeded {
  harborOrg: string;
  harborFac: string;
  baysideOrg: string;
  baysideFac: string;
  deltaOrg: string;
  estuaryOrg: string;
  estuary1: string;
  estuary2: string;
}

function seed(): Seeded {
  const harborOrg = upsertOrganization(db, { name: "Harbor Snacks", domain: "harborsnacks.example", provenance: "fixture" });
  const harborFac = upsertFacility(db, {
    name: "Harbor Snacks — Oakland plant",
    operatorOrgId: harborOrg,
    addressLine: "100 Example Ave",
    city: "Oakland",
    state: "CA",
    zip: "94607",
    facilityType: "production_plant",
    provenance: "fixture",
    isDemo: true,
  });
  const baysideOrg = upsertOrganization(db, { name: "Bayside Bakery Co", provenance: "fixture" });
  const baysideFac = upsertFacility(db, {
    name: "Bayside Bakery — Alameda",
    operatorOrgId: baysideOrg,
    addressLine: "20 Bayside Way",
    city: "Alameda",
    state: "CA",
    zip: "94501",
    provenance: "fixture",
  });
  const deltaOrg = upsertOrganization(db, { name: "Delta Provisions", provenance: "fixture" });
  upsertFacility(db, { name: "Delta Provisions — Oakland", operatorOrgId: deltaOrg, addressLine: "9 Delta Ct", city: "Oakland", state: "CA", zip: "94607", provenance: "fixture" });
  const estuaryOrg = upsertOrganization(db, { name: "Estuary Foods", provenance: "fixture" });
  const estuary1 = upsertFacility(db, { name: "Estuary Foods — Dock St", operatorOrgId: estuaryOrg, addressLine: "1 Dock St", city: "Oakland", state: "CA", zip: "94607", provenance: "fixture" });
  const estuary2 = upsertFacility(db, { name: "Estuary Foods — Wharf St", operatorOrgId: estuaryOrg, addressLine: "2 Wharf St", city: "Oakland", state: "CA", zip: "94607", provenance: "fixture" });
  return { harborOrg, harborFac, baysideOrg, baysideFac, deltaOrg, estuaryOrg, estuary1, estuary2 };
}

async function buildWorkbook(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const customers = wb.addWorksheet("Customer sites");
  customers.addRow(["Customer", "Site", "Street", "City", "State", "ZIP", "Account Owner", "Notes"]);
  customers.addRow(["Harbor Snack Company", "Harbor Snacks — Oakland plant", "100 Example Avenue", "Oakland", "CA", 94607, "Rep One", "Private: renewal talks"]);
  customers.addRow(["Gamma Packaging", "Gamma Packaging — Emeryville", "55 Sample St", "Emeryville", "CA", "94608", "Rep Two", ""]);

  const sf = wb.addWorksheet("Salesforce rows");
  sf.addRow(["Account Name", "Type", "Account Owner", "Website", "Account ID"]);
  sf.addRow(["Bayside Bakery", "Customer - Active", "Rep One", "https://baysidebakery.example", "001EXAMPLE01"]);
  sf.addRow(["Lambda Labs Foods", "Prospect", "Rep Three", "", "001EXAMPLE02"]);
  sf.addRow(["Former Fruit Co", "Former Customer", "Rep Three", "", "001EXAMPLE03"]);

  const calls = wb.addWorksheet("Call list");
  calls.addRow(["Company", "Site", "Address", "City", "State", "Zip", "Contact", "Title", "Phone", "Phone Type", "Direct Line", "Email", "Source URL", "Notes"]);
  calls.addRow(["Estuary Foods", "", "", "Oakland", "CA", "", "", "Plant Manager", "(510) 555-0142", "Main", "", "", "https://estuaryfoods.example/contact", ""]);
  calls.addRow([
    "Pier Seven Pickles",
    "Pier Seven Pickles — Alameda plant",
    "7 Pier Rd",
    "Alameda",
    "CA",
    "94501",
    "Dana Example",
    "Packaging Lead",
    "510-555-0177",
    "",
    "510-555-0178",
    "dana@pierseven.example",
    "https://pierseven.example/team",
    "Fictional test row.",
  ]);

  const evidence = wb.addWorksheet("Contact evidence");
  evidence.addRow(["Company", "Contact", "Title", "Source URL", "Evidence", "Date"]);
  evidence.addRow([
    "Pier Seven Pickles",
    "Dana Example",
    "Packaging Lead",
    { text: "Team page", hyperlink: "https://pierseven.example/team" },
    "Dana Example leads packaging at the Alameda plant.",
    "2026-09-15",
  ]);
  evidence.addRow(["Harbor Snacks", "", "Packaging Engineer", "", "Packaging engineer role named on a job board.", ""]);

  const notes = wb.addWorksheet("Call notes");
  notes.addRow(["Account", "Date", "Outcome", "Notes", "Next Step"]);
  notes.addRow(["Harbor Snacks", new Date(Date.UTC(2026, 9, 1)), "Left voicemail", "Asked for packaging lead.", ""]);
  notes.addRow(["Harbor Snacks", "10/08/2026", "Gatekeeper - referral to plant manager", "Receptionist suggested Thursday.", "Call Thursday after 10"]);
  notes.addRow(["Harbor Snacks", "", "Spoke briefly", "Interested in palletizing", ""]);

  const scratch = wb.addWorksheet("Scratch");
  scratch.addRow(["Foo", "Bar"]);
  scratch.addRow(["1", "2"]);

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

function count(sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}

function match(p: ImportPreview, tab: string, labelStart: string) {
  const m = p.matches.find((x) => x.tab === tab && x.label.startsWith(labelStart));
  if (!m) throw new Error(`no match row for ${tab} ${labelStart}`);
  return m;
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("workbook preview", () => {
  it("recognizes the five tabs, maps headers, stores raw rows and proposes matches", async () => {
    const s = seed();
    const data = await buildWorkbook();
    const p = await previewImport(db, { fileName: "Formic_SDR_Account_Map.xlsx", data }, NOW);

    expect(p.alreadyImported).toBe(false);
    expect(p.tabs.map((t) => [t.sheetName, t.tab])).toEqual([
      ["Customer sites", "customer_sites"],
      ["Salesforce rows", "salesforce_rows"],
      ["Call list", "call_list"],
      ["Contact evidence", "contact_evidence"],
      ["Call notes", "call_notes"],
      ["Scratch", "other"],
    ]);
    const cust = p.tabs[0];
    expect(cust.rowCount).toBe(2);
    expect(cust.newRows).toBe(2);
    expect(cust.mapping).toMatchObject({ accountName: "Customer", siteName: "Site", address: "Street", zip: "ZIP", owner: "Account Owner", notes: "Notes" });
    expect(cust.sample[0]).toMatchObject({ Customer: "Harbor Snack Company", ZIP: "94607" });
    expect(p.tabs[1].mapping).toMatchObject({ accountName: "Account Name", accountType: "Type", owner: "Account Owner", website: "Website", salesforceId: "Account ID" });
    expect(p.tabs[4].mapping).toMatchObject({ accountName: "Account", date: "Date", outcome: "Outcome", notes: "Notes", nextStep: "Next Step" });

    // Raw rows are kept exactly (all columns, including blanks) with their source identity.
    expect(count(`SELECT COUNT(*) AS n FROM import_rows`)).toBe(2 + 3 + 2 + 2 + 3 + 1);
    const raw = db.prepare(`SELECT raw_json, row_number, tab, import_id FROM import_rows WHERE tab = 'customer_sites' AND row_number = 3`).get() as {
      raw_json: string;
      row_number: number;
      tab: string;
      import_id: string;
    };
    expect(JSON.parse(raw.raw_json)).toEqual({
      Customer: "Gamma Packaging",
      Site: "Gamma Packaging — Emeryville",
      Street: "55 Sample St",
      City: "Emeryville",
      State: "CA",
      ZIP: "94608",
      "Account Owner": "Rep Two",
      Notes: "",
    });
    expect(raw.import_id).toBe(p.importId);
    const ev = db.prepare(`SELECT raw_json FROM import_rows WHERE tab = 'contact_evidence' AND row_number = 2`).get() as { raw_json: string };
    expect(JSON.parse(ev.raw_json)).toMatchObject({ "Source URL": "Team page", "Source URL (link)": "https://pierseven.example/team" });
    const note = db.prepare(`SELECT raw_json FROM import_rows WHERE tab = 'call_notes' AND row_number = 2`).get() as { raw_json: string };
    expect(JSON.parse(note.raw_json).Date).toBe("2026-10-01");

    // Matched: one strong candidate (street address + ZIP).
    const harbor = match(p, "customer_sites", "Harbor Snack Company");
    expect(harbor.status).toBe("matched");
    expect(harbor.candidates[0]).toMatchObject({ facilityId: s.harborFac, score: 1 });
    // Unmatched: nothing known.
    expect(match(p, "customer_sites", "Gamma Packaging").status).toBe("unmatched");
    expect(match(p, "call_list", "Pier Seven Pickles").status).toBe("unmatched");
    // Matched by name (corporate suffix ignored) to the org's only site.
    const bay = match(p, "salesforce_rows", "Bayside Bakery");
    expect(bay.status).toBe("matched");
    expect(bay.candidates[0].facilityId).toBe(s.baysideFac);
    // Ambiguous: two Estuary Foods sites in Oakland.
    const est = match(p, "call_list", "Estuary Foods");
    expect(est.status).toBe("ambiguous");
    expect(est.candidates.map((c) => c.facilityId).sort()).toEqual([s.estuary1, s.estuary2].sort());
    expect(match(p, "call_notes", "Harbor Snacks").status).toBe("matched");
    // The unrecognized tab is stored but has no match rows.
    expect(p.matches.some((m) => m.tab === "other")).toBe(false);
  });

  it("rejects empty files, unknown tabs and old .xls workbooks", async () => {
    await expect(previewImport(db, { fileName: "x.csv", data: new Uint8Array() }, NOW)).rejects.toThrow(/empty/);
    await expect(previewImport(db, { fileName: "x.csv", data: new TextEncoder().encode("a,b\n1,2"), tab: "Mystery" }, NOW)).rejects.toBeInstanceOf(HttpError);
    await expect(previewImport(db, { fileName: "old.xls", data: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]) }, NOW)).rejects.toThrow(/xlsx/);
    await expect(previewImport(db, { fileName: "blank.csv", data: new TextEncoder().encode("\n\n") }, NOW)).rejects.toThrow(/No rows/);
  });
});

describe("commit", () => {
  it("marks customers with owner + alias, creates sites, contacts, routes and history", async () => {
    const s = seed();
    const data = await buildWorkbook();
    const p = await previewImport(db, { fileName: "Formic_SDR_Account_Map.xlsx", data }, NOW);
    const est = match(p, "call_list", "Estuary Foods");
    const result = await commitImport(db, p.importId, { resolutions: { [est.importRowId]: { action: "link", facilityId: s.estuary1 } } }, NOW);

    expect(result).toMatchObject({ importId: p.importId, rowsStored: 13, rowsDuplicate: 0, customersMarked: 3, callNotesImported: 3 });
    expect(result.contactsCreated).toBe(3); // Estuary plant manager (role), Dana Example, Harbor packaging engineer (role)
    expect(result.routesCreated).toBe(4); // Estuary switchboard, Pier main + direct + email
    expect(result.unknownOwnership).toBe(3); // Former Fruit, Estuary, Pier Seven — CRM status unknown

    // Customer: org + site, owner, alias with the CRM spelling, internal (rep-only) reference.
    const harbor = db.prepare(`SELECT crm_status, account_owner FROM organizations WHERE id = ?`).get(s.harborOrg);
    expect(harbor).toEqual({ crm_status: "customer", account_owner: "Rep One" });
    expect(findOrganization(db, { name: "Harbor Snack Company" })).toBe(s.harborOrg);
    expect(db.prepare(`SELECT crm_status, account_owner FROM facilities WHERE id = ?`).get(s.harborFac)).toEqual({ crm_status: "customer", account_owner: "Rep One" });
    expect(facilityCard(db, s.harborFac)).toMatchObject({ crmStatus: "customer", accountOwner: "Rep One", isDemo: true });
    const ref = db.prepare(`SELECT kind, internal_only, basis FROM formic_references WHERE org_id = ?`).all(s.harborOrg);
    expect(ref).toEqual([{ kind: "internal_customer", internal_only: 1, basis: "crm_import" }]);
    expect(count(`SELECT COUNT(*) AS n FROM formic_reference_targets WHERE org_id = ?`, s.harborOrg)).toBe(1);
    // The import row is linked to what it matched; the raw row is preserved.
    const harborRow = db.prepare(`SELECT org_id, facility_id, match_status FROM import_rows WHERE id = ?`).get(match(p, "customer_sites", "Harbor").importRowId);
    expect(harborRow).toEqual({ org_id: s.harborOrg, facility_id: s.harborFac, match_status: "matched" });

    // New customer site created from the import.
    const gammaOrg = findOrganization(db, { name: "Gamma Packaging" })!;
    expect(db.prepare(`SELECT crm_status, account_owner, provenance FROM organizations WHERE id = ?`).get(gammaOrg)).toEqual({
      crm_status: "customer",
      account_owner: "Rep Two",
      provenance: "import",
    });
    const gammaFac = db.prepare(`SELECT id, city, zip, provenance, crm_status, timezone FROM facilities WHERE operator_org_id = ?`).get(gammaOrg) as Record<string, unknown>;
    expect(gammaFac).toMatchObject({ city: "Emeryville", zip: "94608", provenance: "import", crm_status: "customer", timezone: "America/Los_Angeles" });

    // Salesforce rows: customer only when Type says so; prospects only for rows present; former customers stay unknown.
    expect(db.prepare(`SELECT crm_status, account_owner, domain FROM organizations WHERE id = ?`).get(s.baysideOrg)).toEqual({
      crm_status: "customer",
      account_owner: "Rep One",
      domain: "baysidebakery.example",
    });
    expect(findOrganization(db, { name: "Bayside Bakery" })).toBe(s.baysideOrg);
    const lambda = findOrganization(db, { name: "Lambda Labs Foods" })!;
    expect(db.prepare(`SELECT crm_status, account_owner FROM organizations WHERE id = ?`).get(lambda)).toEqual({ crm_status: "prospect", account_owner: "Rep Three" });
    const former = findOrganization(db, { name: "Former Fruit Co" })!;
    expect((db.prepare(`SELECT crm_status FROM organizations WHERE id = ?`).get(former) as { crm_status: string }).crm_status).toBe("unknown");
    // Absent from the import: ownership unknown, never "prospect".
    expect((db.prepare(`SELECT crm_status FROM organizations WHERE id = ?`).get(s.deltaOrg) as { crm_status: string }).crm_status).toBe("unknown");

    // Call list: resolved ambiguous row -> role contact + switchboard route on the chosen site only.
    const estRoutes = routeViews(db, s.estuary1);
    expect(estRoutes).toHaveLength(1);
    expect(estRoutes[0]).toMatchObject({ routeType: "facility_switchboard", provenance: "import", callable: true, sourceUrl: "https://estuaryfoods.example/contact" });
    expect(estRoutes[0].phone?.display).toBe("(510) 555-0142");
    expect(routeViews(db, s.estuary2)).toHaveLength(0);
    expect(db.prepare(`SELECT full_name, target_role, role_category FROM contacts WHERE facility_id = ?`).get(s.estuary1)).toEqual({
      full_name: null,
      target_role: "Plant Manager",
      role_category: "plant_ops",
    });

    // New prospect site with a named contact, direct line, main number and email.
    const pierOrg = findOrganization(db, { name: "Pier Seven Pickles" })!;
    const pierFac = (db.prepare(`SELECT id FROM facilities WHERE operator_org_id = ?`).get(pierOrg) as { id: string }).id;
    const pier = db.prepare(`SELECT id, full_name, title, email, email_status, provenance FROM contacts WHERE facility_id = ?`).all(pierFac) as Record<string, unknown>[];
    expect(pier).toHaveLength(1); // the call list and the contact evidence tab describe the same person
    expect(pier[0]).toMatchObject({ full_name: "Dana Example", title: "Packaging Lead", email: "dana@pierseven.example", email_status: "published", provenance: "import" });
    const pierRoutes = routeViews(db, pierFac);
    const main = pierRoutes.find((r) => r.phone?.display === "(510) 555-0177")!;
    const direct = pierRoutes.find((r) => r.phone?.display === "(510) 555-0178")!;
    expect(main).toMatchObject({ routeType: "facility_switchboard", contactId: null, label: "Imported number (type not stated)" });
    expect(direct).toMatchObject({ routeType: "direct_line", contactId: pier[0].id, provenance: "import" });
    expect(pierRoutes.some((r) => r.routeType === "email" && r.email === "dana@pierseven.example")).toBe(true);
    const pierCard = facilityCard(db, pierFac)!;
    expect(pierCard).toMatchObject({ provenance: "import", crmStatus: "unknown", callable: true });

    // Contact evidence: published claim from the row's URL; a row without a URL cites import://<hash>/<tab>/<row>.
    const danaEv = db
      .prepare(`SELECT e.status, s.url FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_type = 'contact' AND e.subject_id = ? AND s.url = ?`)
      .get(pier[0].id, "https://pierseven.example/team");
    expect(danaEv).toEqual({ status: "published", url: "https://pierseven.example/team" });
    const harborRole = db.prepare(`SELECT id FROM contacts WHERE facility_id = ? AND target_role = 'Packaging Engineer'`).get(s.harborFac) as { id: string };
    const roleEv = db
      .prepare(`SELECT e.status, s.url, s.provider FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.subject_type = 'contact' AND e.subject_id = ?`)
      .get(harborRole.id) as { status: string; url: string; provider: string };
    expect(roleEv.status).toBe("hypothesis");
    expect(roleEv.provider).toBe("import");
    expect(roleEv.url).toMatch(/^import:\/\/[0-9a-f]{64}\/contact_evidence\/3$/);

    // Call notes: clear dated outcomes become history keyed "import:<row_hash>" (excluded from metrics); the rest is a note.
    const acts = db.prepare(`SELECT idempotency_key, outcome, campaign_id, occurred_at, reached_person, notes FROM call_activities ORDER BY occurred_at`).all() as Record<string, unknown>[];
    expect(acts.map((a) => a.outcome)).toEqual(["voicemail", "referral"]);
    expect(acts.every((a) => String(a.idempotency_key).startsWith("import:") && a.campaign_id === null)).toBe(true);
    expect(acts[0].occurred_at).toBe("2026-10-01T19:00:00.000Z");
    expect(acts[1]).toMatchObject({ occurred_at: "2026-10-08T19:00:00.000Z", reached_person: 1 });
    expect(String(acts[1].notes)).toContain("Next step: Call Thursday after 10");
    expect(count(`SELECT COUNT(*) AS n FROM call_activities WHERE idempotency_key NOT LIKE 'import:%'`)).toBe(0);
    const undated = db.prepare(`SELECT claim, status FROM evidence WHERE subject_id = ? AND field = 'crm' AND value = 'call_note'`).all(s.harborFac) as { claim: string; status: string }[];
    expect(undated).toHaveLength(1);
    expect(undated[0].claim).toMatch(/^Imported call note \(undated\): Outcome: Spoke briefly · Interested in palletizing/);
    expect((db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(s.harborFac) as { lead_status: string }).lead_status).toBe("engaged");

    // The import is committed and committing again returns the same result without changes.
    expect((db.prepare(`SELECT status FROM imports WHERE id = ?`).get(p.importId) as { status: string }).status).toBe("committed");
    const again = await commitImport(db, p.importId, { resolutions: {} }, NOW);
    expect(again).toEqual(result);
  });

  it("re-importing the same export keeps one copy of rows, records and history", async () => {
    const s = seed();
    const data = await buildWorkbook();
    const p1 = await previewImport(db, { fileName: "Formic_SDR_Account_Map.xlsx", data }, NOW);
    const est = match(p1, "call_list", "Estuary Foods");
    await commitImport(db, p1.importId, { resolutions: { [est.importRowId]: { action: "link", facilityId: s.estuary1 } } }, NOW);

    const snapshot = () => ({
      rows: count(`SELECT COUNT(*) AS n FROM import_rows`),
      orgs: count(`SELECT COUNT(*) AS n FROM organizations`),
      aliases: count(`SELECT COUNT(*) AS n FROM org_aliases`),
      facilities: count(`SELECT COUNT(*) AS n FROM facilities`),
      contacts: count(`SELECT COUNT(*) AS n FROM contacts`),
      phones: count(`SELECT COUNT(*) AS n FROM phone_numbers`),
      routes: count(`SELECT COUNT(*) AS n FROM contact_routes`),
      evidence: count(`SELECT COUNT(*) AS n FROM evidence`),
      activities: count(`SELECT COUNT(*) AS n FROM call_activities`),
      refs: count(`SELECT COUNT(*) AS n FROM formic_references`),
      sources: count(`SELECT COUNT(*) AS n FROM sources`),
    });
    const before = snapshot();

    const later = new Date(NOW.getTime() + 3600_000);
    const p2 = await previewImport(db, { fileName: "Formic_SDR_Account_Map (1).xlsx", data }, later);
    expect(p2.alreadyImported).toBe(true);
    expect(p2.tabs.every((t) => t.newRows === 0)).toBe(true);
    // The row resolved earlier is now linked, so it previews as matched.
    expect(match(p2, "call_list", "Estuary Foods")).toMatchObject({ status: "matched" });
    const r2 = await commitImport(db, p2.importId, { resolutions: {} }, later);
    expect(r2).toMatchObject({ rowsStored: 0, rowsDuplicate: 13, customersMarked: 0, contactsCreated: 0, routesCreated: 0, callNotesImported: 0 });
    expect(snapshot()).toEqual(before);
  });

  it("leaves ambiguous rows for Nick and skips rows he skips", async () => {
    const s = seed();
    const data = await buildWorkbook();
    const p = await previewImport(db, { fileName: "map.xlsx", data }, NOW);
    const gamma = match(p, "customer_sites", "Gamma Packaging");
    const r = await commitImport(db, p.importId, { resolutions: { [gamma.importRowId]: { action: "skip" } } }, NOW);
    expect(r.customersMarked).toBe(2);
    expect(findOrganization(db, { name: "Gamma Packaging" })).toBeNull();
    // Ambiguous Estuary row without a resolution: nothing written to either site.
    expect(routeViews(db, s.estuary1)).toHaveLength(0);
    expect(routeViews(db, s.estuary2)).toHaveLength(0);
    expect((db.prepare(`SELECT match_status, facility_id FROM import_rows WHERE id = ?`).get(match(p, "call_list", "Estuary").importRowId) as Record<string, unknown>)).toEqual({
      match_status: "ambiguous",
      facility_id: null,
    });
  });

  it("validates resolutions and unknown imports", async () => {
    seed();
    const data = await buildWorkbook();
    const p = await previewImport(db, { fileName: "map.xlsx", data }, NOW);
    const est = match(p, "call_list", "Estuary Foods");
    await expect(commitImport(db, p.importId, { resolutions: { [est.importRowId]: { action: "link", facilityId: "fac_missing" } } }, NOW)).rejects.toThrow(/not found/);
    await expect(commitImport(db, p.importId, { resolutions: { [est.importRowId]: { action: "link" } } }, NOW)).rejects.toBeInstanceOf(HttpError);
    await expect(commitImport(db, "imp_missing", { resolutions: {} }, NOW)).rejects.toThrow(/Import not found/);
    // Nothing was applied by the rejected attempts.
    expect((db.prepare(`SELECT status FROM imports WHERE id = ?`).get(p.importId) as { status: string }).status).toBe("previewed");
  });
});

describe("CSV imports", () => {
  it("takes the tab from the form field or the file name", async () => {
    const data = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "import", "call_list.csv")));
    const byName = await previewImport(db, { fileName: "Formic_SDR_Account_Map - Call list.csv", data }, NOW);
    expect(byName.tabs).toHaveLength(1);
    expect(byName.tabs[0]).toMatchObject({ tab: "call_list", rowCount: 3, newRows: 3 });
    expect(byName.tabs[0].mapping).toMatchObject({ accountName: "Company", siteName: "Site", phone: "Phone", phoneType: "Phone Type", sourceUrl: "Source URL" });

    const csv = new TextEncoder().encode("Account,Date,Outcome\r\nHarbor Snacks,2026-10-01,No answer\r\nHarbor Snacks,2026-10-01,No answer\r\n");
    const byField = await previewImport(db, { fileName: "export.csv", data: csv, tab: "Call notes" }, NOW);
    expect(byField.tabs[0]).toMatchObject({ tab: "call_notes", sheetName: "Call notes", rowCount: 1 }); // duplicate row stored once

    const r = await commitImport(db, byName.importId, { resolutions: {} }, NOW);
    expect(r.facilitiesLinked).toBe(3);
    const gamma = findOrganization(db, { name: "Gamma Packaging, Inc." })!;
    const fac = db.prepare(`SELECT id, address_line, city, zip FROM facilities WHERE operator_org_id = ?`).get(gamma) as Record<string, unknown>;
    expect(fac).toMatchObject({ address_line: "55 Sample St", city: "Emeryville", zip: "94608" });
    const routes = routeViews(db, fac.id as string);
    expect(routes[0].phone?.e164).toBe("+15105550188");
  });

  it("a partial customer import leaves every other account's ownership unknown", async () => {
    const a = upsertOrganization(db, { name: "Alpha Mills", provenance: "fixture" });
    const b = upsertOrganization(db, { name: "Beta Brewing", provenance: "fixture" });
    upsertFacility(db, { name: "Beta Brewing — Alameda", operatorOrgId: b, city: "Alameda", state: "CA", provenance: "fixture" });
    const csv = new TextEncoder().encode("Customer,Owner\nAlpha Mills,Rep One\n");
    const p = await previewImport(db, { fileName: "Customer sites.csv", data: csv }, NOW);
    expect(p.tabs[0].tab).toBe("customer_sites");
    expect(p.matches[0]).toMatchObject({ status: "matched" });
    const r = await commitImport(db, p.importId, { resolutions: {} }, NOW);
    expect(r).toMatchObject({ customersMarked: 1, unknownOwnership: 0 });
    expect(db.prepare(`SELECT crm_status, account_owner FROM organizations WHERE id = ?`).get(a)).toEqual({ crm_status: "customer", account_owner: "Rep One" });
    expect(db.prepare(`SELECT crm_status, account_owner FROM organizations WHERE id = ?`).get(b)).toEqual({ crm_status: "unknown", account_owner: null });
    expect(count(`SELECT COUNT(*) AS n FROM organizations WHERE crm_status = 'prospect'`)).toBe(0);
    expect(count(`SELECT COUNT(*) AS n FROM facilities WHERE crm_status <> 'unknown'`)).toBe(0);
  });
});
