/**
 * CRM workbook / CSV import: a repeatable preview -> commit path.
 *
 * Preview stores every data row once (row_hash = sha256(tab + canonical JSON of the raw row), so re-importing the same
 * export keeps one copy), keeps the raw row exactly, maps headers to canonical fields, and proposes matches against
 * existing organizations (name / alias / domain) and facilities (normalized street address + ZIP/city).
 *
 * Commit applies rows idempotently through repo.ts:
 * - Customer sites / Salesforce rows: mark the org (and linked site) as a Formic customer only when the row says so,
 *   set the account owner, keep the CRM account name as an alias, record an internal (rep-only) customer reference.
 * - Call list: facility, contact, phone routes (provenance "import").
 * - Contact evidence: sources + claim-level evidence, contacts and routes.
 * - Call notes: clear outcomes with a date become call history (idempotency key "import:<row_hash>", excluded from
 *   metrics and campaign attempt counts); anything else is kept as a facility note.
 * An organization absent from a partial import is never marked "prospect": its CRM status stays unknown.
 * Imported text is untrusted data and private: it is stored locally and never sent to search or enrichment services.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { ImportCommitRequest, ImportCommitResult, ImportPreview } from "../api-types";
import { revalidateAfterWrite } from "../review/revalidate";
import { CALL_OUTCOMES } from "../types";
import type { CallOutcome, LeadStatus } from "../types";
import { HttpError, badRequest, notFound } from "../http";
import {
  addAlias,
  addEvidence,
  audit,
  findFacility,
  findOrganization,
  upsertContact,
  upsertFacility,
  upsertOrganization,
  upsertPhone,
  upsertRoute,
  upsertSource,
  type FacilityInput,
} from "../repo";
import { newId, nowIso, sha256, stableId } from "../util/ids";
import { parsePhone } from "../util/phone";
import { isoDate } from "../util/time";
import { normalizeDomain, normalizeOrgName, normalizeStreet, squish, truncate } from "../util/text";
import { IMPORTED_ACTIVITY_PREFIX } from "../campaigns/campaigns";
import { getActiveTerritory, applyTerritory } from "../research/territory";
import {
  LINK_SUFFIX,
  TAB_LABEL,
  extractFields,
  mapHeaders,
  previewMapping,
  recognizeTab,
  recognizeTabName,
  IMPORT_TABS,
  normalizeHeader,
  type CanonicalField,
  type FieldMapping,
  type ImportTab,
  type RawRow,
} from "./mapping";
import {
  classifyPhone,
  classifyRole,
  cleanEmail,
  emailDomain,
  httpUrl,
  isCustomerRow,
  isProspectRow,
  mapOutcome,
  parseImportDate,
  splitAddress,
  type AddressParts,
} from "./parse";
import { ImportFormatError, detectFormat, readCsvSheet, readXlsxSheets, type SheetData, type SheetRow } from "./sheets";
import { stateTimeZone } from "./states";

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

type Fields = Partial<Record<CanonicalField, string>>;
type Candidate = ImportPreview["matches"][number]["candidates"][number];
type MatchStatus = ImportPreview["matches"][number]["status"];

interface StoredSheet {
  sheetName: string;
  tab: ImportTab;
  columns: string[];
  mapping: FieldMapping;
  rowCount: number;
  rowIds: string[];
  newRowIds: string[];
}

interface ImportSummary {
  version: 1;
  fileName: string;
  format: "xlsx" | "csv";
  sheets: StoredSheet[];
  result?: ImportCommitResult;
}

interface ImportRowRecord {
  id: string;
  row_hash: string;
  import_id: string;
  tab: string;
  row_number: number;
  raw_json: string;
  mapped_json: string | null;
  match_status: string;
  org_id: string | null;
  facility_id: string | null;
  candidates_json: string | null;
  created_at: string;
}

interface ImportRecord {
  id: string;
  file_name: string;
  file_hash: string;
  status: "previewed" | "committed";
  summary_json: string | null;
  created_at: string;
  committed_at: string | null;
}

export interface ImportFileInput {
  fileName: string;
  data: Uint8Array;
  /** CSV only: tab key or label from the form ("Call list", "call_list"). */
  tab?: string | null;
}

/* ------------------------------------------------------------------ */
/* Row identity                                                        */
/* ------------------------------------------------------------------ */

function rawRow(headers: string[], row: SheetRow): RawRow {
  const raw: RawRow = {};
  headers.forEach((h, i) => {
    raw[h] = row.values[i] ?? "";
    const link = row.links[i];
    if (link) raw[h + LINK_SUFFIX] = link;
  });
  return raw;
}

/** Canonical JSON of a raw row: header keys normalized and sorted, values whitespace-collapsed, blanks dropped. */
export function canonicalRowJson(raw: RawRow): string {
  const entries = Object.entries(raw)
    .map(([k, v]) => [normalizeHeader(k) || k, String(v ?? "").replace(/\s+/g, " ").trim()] as [string, string])
    .filter(([, v]) => v !== "")
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return JSON.stringify(entries);
}

export function importRowHash(tab: string, raw: RawRow): string {
  return sha256(`${tab}\n${canonicalRowJson(raw)}`);
}

function sanitizeFileName(name: string): string {
  const base = (name || "upload").split(/[\\/]/).pop() ?? "upload";
  return truncate(squish(base.replace(/[\u0000-\u001f]/g, "")), 200) || "upload";
}

function committedRowIds(db: DB): Set<string> {
  const out = new Set<string>();
  const rows = db.prepare(`SELECT summary_json FROM imports WHERE status = 'committed'`).all() as { summary_json: string | null }[];
  for (const r of rows) {
    const s = parseJson<ImportSummary | null>(r.summary_json, null);
    for (const sheet of s?.sheets ?? []) for (const id of sheet.rowIds ?? []) out.add(id);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

interface FacIdx {
  id: string;
  name: string;
  normName: string;
  street: string | null;
  city: string | null;
  state: string | null;
  zip5: string | null;
  orgIds: string[];
}

interface MatchIndex {
  orgName: Map<string, string>;
  byNorm: Map<string, string>;
  normEntries: { norm: string; tokens: string[]; orgId: string }[];
  byDomain: Map<string, string>;
  facilities: FacIdx[];
  facByOrg: Map<string, FacIdx[]>;
  facById: Map<string, FacIdx>;
}

function buildMatchIndex(db: DB): MatchIndex {
  const orgs = db.prepare(`SELECT id, name, normalized_name, domain FROM organizations`).all() as {
    id: string;
    name: string;
    normalized_name: string;
    domain: string | null;
  }[];
  const aliases = db.prepare(`SELECT org_id, normalized_alias FROM org_aliases`).all() as { org_id: string; normalized_alias: string }[];
  const ix: MatchIndex = {
    orgName: new Map(),
    byNorm: new Map(),
    normEntries: [],
    byDomain: new Map(),
    facilities: [],
    facByOrg: new Map(),
    facById: new Map(),
  };
  for (const o of orgs) {
    ix.orgName.set(o.id, o.name);
    ix.byNorm.set(o.normalized_name, o.id);
    ix.normEntries.push({ norm: o.normalized_name, tokens: o.normalized_name.split(" ").filter(Boolean), orgId: o.id });
    if (o.domain && !ix.byDomain.has(o.domain)) ix.byDomain.set(o.domain, o.id);
  }
  for (const a of aliases) {
    if (!ix.byNorm.has(a.normalized_alias)) ix.byNorm.set(a.normalized_alias, a.org_id);
    ix.normEntries.push({ norm: a.normalized_alias, tokens: a.normalized_alias.split(" ").filter(Boolean), orgId: a.org_id });
  }
  const facs = db
    .prepare(`SELECT id, name, operator_org_id, brand_org_id, parent_org_id, address_line, city, state, zip FROM facilities`)
    .all() as {
    id: string;
    name: string;
    operator_org_id: string | null;
    brand_org_id: string | null;
    parent_org_id: string | null;
    address_line: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
  }[];
  for (const f of facs) {
    const fi: FacIdx = {
      id: f.id,
      name: f.name,
      normName: normalizeOrgName(f.name),
      street: f.address_line ? normalizeStreet(f.address_line) : null,
      city: f.city ? f.city.trim().toLowerCase() : null,
      state: f.state ? f.state.trim().toLowerCase() : null,
      zip5: f.zip ? f.zip.slice(0, 5) : null,
      orgIds: [...new Set([f.operator_org_id, f.brand_org_id, f.parent_org_id].filter((x): x is string => !!x))],
    };
    ix.facilities.push(fi);
    ix.facById.set(fi.id, fi);
    for (const o of fi.orgIds) {
      const list = ix.facByOrg.get(o) ?? [];
      list.push(fi);
      ix.facByOrg.set(o, list);
    }
  }
  return ix;
}

function facLabel(f: FacIdx | { name: string; city: string | null; state: string | null }): string {
  const city = f.city ? f.city.replace(/\b\w/g, (c) => c.toUpperCase()) : null;
  const st = f.state ? f.state.toUpperCase() : null;
  return [f.name, [city, st].filter(Boolean).join(", ")].filter(Boolean).join(" — ");
}

function fuzzyOrgMatches(n: string, ix: MatchIndex): Map<string, number> {
  const out = new Map<string, number>();
  if (n.length < 4) return out;
  const tokens = n.split(" ").filter(Boolean);
  for (const e of ix.normEntries) {
    if (!e.tokens.length || e.norm === n) continue;
    const [short, long] = tokens.length <= e.tokens.length ? [tokens, e.tokens] : [e.tokens, tokens];
    let score = 0;
    if (short.join(" ").length >= 5 && short.every((t, i) => long[i] === t)) score = 0.7;
    else {
      const a = new Set(tokens);
      const b = new Set(e.tokens);
      const inter = [...a].filter((t) => b.has(t)).length;
      const jac = inter / new Set([...a, ...b]).size;
      if (jac >= 0.6) score = 0.6;
    }
    if (score > (out.get(e.orgId) ?? 0)) out.set(e.orgId, score);
  }
  return out;
}

function rowLocation(fields: Fields): AddressParts {
  return splitAddress(fields.address, { city: fields.city, state: fields.state, zip: fields.zip });
}

function rowDomains(fields: Fields): { domain: string; weight: number }[] {
  const out: { domain: string; weight: number }[] = [];
  const add = (d: string | null, w: number) => {
    if (d && !out.some((x) => x.domain === d)) out.push({ domain: d, weight: w });
  };
  add(normalizeDomain(fields.domain ?? null), 0.95);
  add(normalizeDomain(fields.website ?? null), 0.95);
  add(emailDomain(fields.email), 0.85);
  return out;
}

export function rowLabel(fields: Fields, rowNumber: number): string {
  const who = fields.accountName ?? fields.siteName ?? fields.contactName ?? `Row ${rowNumber}`;
  const loc = rowLocation(fields);
  const where = [loc.city, loc.state].filter(Boolean).join(", ");
  return where ? `${who} · ${where}` : who;
}

/** Candidates for one row: organizations by name/alias/domain, facilities by normalized address or org + city. */
function computeMatch(
  ix: MatchIndex,
  fields: Fields,
  linked: { orgId: string | null; facilityId: string | null } | null,
): { status: MatchStatus; candidates: Candidate[] } {
  const cands = new Map<string, Candidate>();
  const put = (c: Candidate) => {
    const key = `${c.facilityId ?? ""}|${c.orgId ?? ""}`;
    const cur = cands.get(key);
    if (!cur || cur.score < c.score) cands.set(key, { ...c, score: Math.round(c.score * 100) / 100 });
  };
  if (linked && (linked.facilityId || linked.orgId)) {
    const f = linked.facilityId ? ix.facById.get(linked.facilityId) : undefined;
    put({
      facilityId: linked.facilityId,
      orgId: linked.orgId,
      label: f ? facLabel(f) : (linked.orgId && ix.orgName.get(linked.orgId)) || "Linked record",
      score: 1,
    });
  }

  const orgScores = new Map<string, number>();
  const bump = (id: string, s: number) => orgScores.set(id, Math.max(orgScores.get(id) ?? 0, s));
  const acct = fields.accountName ? normalizeOrgName(fields.accountName) : "";
  if (acct) {
    const exact = ix.byNorm.get(acct);
    if (exact) bump(exact, 1);
    else for (const [id, s] of fuzzyOrgMatches(acct, ix)) bump(id, s);
  }
  const site = fields.siteName ? normalizeOrgName(fields.siteName) : "";
  if (site && site !== acct) {
    const exact = ix.byNorm.get(site);
    if (exact) bump(exact, 0.9);
  }
  for (const d of rowDomains(fields)) {
    const id = ix.byDomain.get(d.domain);
    if (id) bump(id, d.weight);
  }

  const loc = rowLocation(fields);
  const street = loc.line ? normalizeStreet(loc.line) : null;
  const city = loc.city?.toLowerCase() ?? null;
  const state = loc.state?.toLowerCase() ?? null;
  const zip5 = loc.zip ? loc.zip.slice(0, 5) : null;

  if (street) {
    for (const f of ix.facilities) {
      if (f.street && f.street === street && ((zip5 && f.zip5 === zip5) || (city && f.city === city))) {
        put({ facilityId: f.id, orgId: f.orgIds[0] ?? null, label: facLabel(f), score: 1 });
      }
    }
  }

  for (const [orgId, os] of orgScores) {
    const facs = ix.facByOrg.get(orgId) ?? [];
    let any = false;
    for (const f of facs) {
      let score = 0;
      if (city) {
        if (f.city !== city || (state && f.state && f.state !== state)) continue;
        score = street && f.street && f.street !== street ? os * 0.6 : os * 0.97;
      } else if (!street) {
        score = facs.length === 1 ? os * 0.9 : os * 0.6;
      } else {
        continue;
      }
      put({ facilityId: f.id, orgId, label: facLabel(f), score });
      any = true;
    }
    if (!any) put({ facilityId: null, orgId, label: `${ix.orgName.get(orgId) ?? "Organization"} (organization)`, score: os });
  }

  // A facility whose own name matches the site / account label.
  for (const n of [site, acct].filter(Boolean)) {
    for (const f of ix.facilities) {
      if (f.normName !== n) continue;
      if (city && f.city && f.city !== city) continue;
      put({ facilityId: f.id, orgId: f.orgIds[0] ?? null, label: facLabel(f), score: 0.8 });
    }
  }

  const candidates = [...cands.values()].sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, 5);
  // A row applied by an earlier commit keeps the record it was linked to (Nick's resolution or a strong match).
  if (linked && (linked.facilityId || linked.orgId)) {
    const isLinked = (c: Candidate) => c.facilityId === linked.facilityId && c.orgId === linked.orgId;
    return { status: "matched", candidates: [...candidates.filter(isLinked), ...candidates.filter((c) => !isLinked(c))].slice(0, 5) };
  }
  if (!candidates.length) return { status: "unmatched", candidates };
  const [top, second] = candidates;
  const sameTarget = (a: Candidate, b: Candidate) =>
    (a.facilityId && a.facilityId === b.facilityId) || (!a.facilityId && !b.facilityId && a.orgId === b.orgId);
  const clear = !second || second.score <= top.score - 0.1 || sameTarget(top, second);
  return { status: top.score >= 0.85 && clear ? "matched" : "ambiguous", candidates };
}

/* ------------------------------------------------------------------ */
/* Preview                                                             */
/* ------------------------------------------------------------------ */

export async function previewImport(db: DB, file: ImportFileInput, now: Date = new Date()): Promise<ImportPreview> {
  const fileName = sanitizeFileName(file.fileName);
  const data = file.data;
  if (!data || data.byteLength === 0) throw badRequest("The file is empty.");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new HttpError(413, "The file is larger than 20 MB. Export the tabs you need as CSV.", "too_large");
  const tabHint = file.tab?.trim() || null;
  if (tabHint && !recognizeTabName(tabHint)) {
    throw badRequest(`Unknown tab "${truncate(tabHint, 60)}". Use one of: ${IMPORT_TABS.map((t) => TAB_LABEL[t]).join(", ")}.`);
  }

  let sheets: SheetData[];
  let format: "xlsx" | "csv";
  try {
    format = detectFormat(fileName, data);
    if (format === "xlsx") {
      sheets = await readXlsxSheets(data);
    } else {
      const hinted = recognizeTabName(tabHint);
      const base = fileName.replace(/\.[^.]+$/, "");
      const sheet = readCsvSheet(data, hinted ? TAB_LABEL[hinted] : base || "CSV");
      sheets = sheet ? [sheet] : [];
    }
  } catch (e) {
    if (e instanceof ImportFormatError) throw badRequest(e.message);
    throw e;
  }
  if (!sheets.length) throw badRequest("No rows found. The first non-empty row should hold the column headers.");

  const fileHash = sha256(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  const ts = nowIso(now);
  const importId = newId("imp");

  return db.transaction((): ImportPreview => {
    const committed = committedRowIds(db);
    const alreadyImported = !!db.prepare(`SELECT 1 FROM imports WHERE file_hash = ? AND status = 'committed' LIMIT 1`).get(fileHash);
    const ix = buildMatchIndex(db);
    db.prepare(`INSERT INTO imports (id, file_name, file_hash, status, summary_json, created_at) VALUES (?, ?, ?, 'previewed', ?, ?)`).run(
      importId,
      fileName,
      fileHash,
      "{}",
      ts,
    );
    const insertRow = db.prepare(
      `INSERT INTO import_rows (id, row_hash, import_id, tab, row_number, raw_json, mapped_json, match_status, candidates_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'unmatched', NULL, ?) ON CONFLICT(row_hash) DO NOTHING`,
    );
    const getRow = db.prepare(`SELECT * FROM import_rows WHERE row_hash = ?`);
    const updateMatch = db.prepare(
      `UPDATE import_rows SET match_status = ?, candidates_json = ? WHERE id = ? AND org_id IS NULL AND facility_id IS NULL`,
    );

    const stored: StoredSheet[] = [];
    const tabsOut: ImportPreview["tabs"] = [];
    const matches: ImportPreview["matches"] = [];

    for (const sheet of sheets) {
      const tab = recognizeTab(sheet.sheetName, sheet.headers, format === "csv" ? tabHint : null);
      const mapping = mapHeaders(sheet.headers, tab);
      const rowIds: string[] = [];
      const newRowIds: string[] = [];
      const seen = new Set<string>();
      const sample: Record<string, unknown>[] = [];
      for (const row of sheet.rows) {
        const raw = rawRow(sheet.headers, row);
        const fields = extractFields(raw, mapping);
        const hash = importRowHash(tab, raw);
        insertRow.run(newId("ir"), hash, importId, tab, row.rowNumber, JSON.stringify(raw), JSON.stringify({ sheet: sheet.sheetName, fields }), ts);
        const rec = getRow.get(hash) as ImportRowRecord;
        if (seen.has(rec.id)) continue; // identical rows in one sheet: one copy
        seen.add(rec.id);
        rowIds.push(rec.id);
        if (!committed.has(rec.id)) newRowIds.push(rec.id);
        if (sample.length < 3) sample.push(raw);
        if (tab === "other") continue;
        const linked = rec.org_id || rec.facility_id ? { orgId: rec.org_id, facilityId: rec.facility_id } : null;
        const m = computeMatch(ix, fields, linked);
        updateMatch.run(m.status, JSON.stringify(m.candidates), rec.id);
        matches.push({
          importRowId: rec.id,
          tab,
          rowNumber: row.rowNumber,
          label: rowLabel(fields, row.rowNumber),
          status: m.status,
          candidates: m.candidates,
        });
      }
      stored.push({ sheetName: sheet.sheetName, tab, columns: sheet.headers, mapping, rowCount: rowIds.length, rowIds, newRowIds });
      tabsOut.push({
        tab,
        sheetName: sheet.sheetName,
        rowCount: rowIds.length,
        newRows: newRowIds.length,
        columns: sheet.headers,
        mapping: previewMapping(mapping),
        sample,
      });
    }

    const summary: ImportSummary = { version: 1, fileName, format, sheets: stored };
    db.prepare(`UPDATE imports SET summary_json = ? WHERE id = ?`).run(JSON.stringify(summary), importId);
    audit(db, "import", importId, "preview", { fileName, sheets: stored.map((s) => ({ sheet: s.sheetName, tab: s.tab, rows: s.rowCount, new: s.newRowIds.length })) });
    return { importId, fileName, alreadyImported, tabs: tabsOut, matches };
  }).immediate();
}

/* ------------------------------------------------------------------ */
/* Commit                                                              */
/* ------------------------------------------------------------------ */

type Resolution = ImportCommitRequest["resolutions"][string];
type Decision = { action: "link"; facilityId: string | null; orgId: string | null } | { action: "new" } | { action: "skip" };

interface CommitCtx {
  db: DB;
  ts: string;
  now: Date;
  committedBefore: Set<string>;
  orgs: Set<string>;
  facilities: Set<string>;
  customersMarked: Set<string>;
  createdFacilities: Set<string>;
  callNotesImported: number;
  importMeta: Map<string, { fileHash: string; fileName: string; createdAt: string }>;
  sources: Map<string, string>;
}

const TAB_ORDER: ImportTab[] = ["customer_sites", "salesforce_rows", "call_list", "contact_evidence", "call_notes", "other"];

function importMeta(ctx: CommitCtx, importId: string): { fileHash: string; fileName: string; createdAt: string } {
  let m = ctx.importMeta.get(importId);
  if (!m) {
    const r = ctx.db.prepare(`SELECT file_hash, file_name, created_at FROM imports WHERE id = ?`).get(importId) as
      | { file_hash: string; file_name: string; created_at: string }
      | undefined;
    m = { fileHash: r?.file_hash ?? "unknown", fileName: r?.file_name ?? "import", createdAt: r?.created_at ?? ctx.ts };
    ctx.importMeta.set(importId, m);
  }
  return m;
}

/** Source for the sheet a row first came from: import://<file-hash>/<tab> (file + sheet identify the source). */
function sheetSource(ctx: CommitCtx, row: ImportRowRecord, sheetName: string): string {
  const meta = importMeta(ctx, row.import_id);
  const url = `import://${meta.fileHash}/${row.tab}`;
  let id = ctx.sources.get(url);
  if (!id) {
    id = upsertSource(ctx.db, { url, title: `${meta.fileName} · ${sheetName}`, provider: "import", provenance: "import", retrievedAt: meta.createdAt });
    ctx.sources.set(url, id);
  }
  return id;
}

/** Per-row source for contact evidence without its own URL: import://<file-hash>/<tab>/<row>. */
function rowSource(ctx: CommitCtx, row: ImportRowRecord, sheetName: string): string {
  const meta = importMeta(ctx, row.import_id);
  return upsertSource(ctx.db, {
    url: `import://${meta.fileHash}/${row.tab}/${row.row_number}`,
    title: `${meta.fileName} · ${sheetName} · row ${row.row_number}`,
    provider: "import",
    provenance: "import",
    retrievedAt: meta.createdAt,
  });
}

function decide(row: ImportRowRecord, res: Resolution | undefined): Decision {
  if (res) {
    if (res.action === "link") return { action: "link", facilityId: res.facilityId ?? null, orgId: res.orgId ?? null };
    return { action: res.action };
  }
  if (row.facility_id || row.org_id) return { action: "link", facilityId: row.facility_id, orgId: row.org_id };
  const cands = parseJson<Candidate[]>(row.candidates_json, []);
  if (row.match_status === "matched" && cands[0]) return { action: "link", facilityId: cands[0].facilityId, orgId: cands[0].orgId };
  if (row.match_status === "unmatched") return { action: "new" };
  return { action: "skip" }; // ambiguous rows wait for Nick's choice
}

function facilityOrg(db: DB, facilityId: string): string | null {
  const f = db.prepare(`SELECT operator_org_id, brand_org_id, parent_org_id FROM facilities WHERE id = ?`).get(facilityId) as
    | { operator_org_id: string | null; brand_org_id: string | null; parent_org_id: string | null }
    | undefined;
  return f ? (f.operator_org_id ?? f.brand_org_id ?? f.parent_org_id) : null;
}

function orgRow(db: DB, orgId: string): { id: string; name: string; normalized_name: string; crm_status: string; domain: string | null } | null {
  return (
    (db.prepare(`SELECT id, name, normalized_name, crm_status, domain FROM organizations WHERE id = ?`).get(orgId) as
      | { id: string; name: string; normalized_name: string; crm_status: string; domain: string | null }
      | undefined) ?? null
  );
}

/** Fill a linked organization's blank domain/website from the row (never overwrites, never steals another org's domain). */
function fillOrgWeb(db: DB, orgId: string, fields: Fields, ts: string): void {
  const domain = normalizeDomain(fields.domain ?? fields.website ?? null);
  const website = httpUrl(fields.website) ?? null;
  if (!domain && !website) return;
  const taken = domain ? (db.prepare(`SELECT id FROM organizations WHERE domain = ? AND id <> ? LIMIT 1`).get(domain, orgId) as { id: string } | undefined) : undefined;
  db.prepare(`UPDATE organizations SET domain = COALESCE(domain, ?), website = COALESCE(website, ?), updated_at = ? WHERE id = ?`).run(
    taken ? null : domain,
    website,
    ts,
    orgId,
  );
}

function facilityName(fields: Fields, orgName: string, loc: AddressParts): string {
  if (fields.siteName) return fields.siteName;
  return loc.city ? `${orgName} — ${loc.city}` : orgName;
}

/**
 * Facility for an organization at the row's location: an existing site (same address, or same org + city), else a
 * new imported site when `create` is set. Without any location, an org with exactly one site resolves to it.
 */
function facilityForOrg(ctx: CommitCtx, orgId: string, fields: Fields, create: boolean): string | null {
  const db = ctx.db;
  const org = orgRow(db, orgId);
  if (!org) return null;
  const loc = rowLocation(fields);
  if (loc.line || loc.city) {
    const input: FacilityInput = {
      name: facilityName(fields, org.name, loc),
      operatorOrgId: orgId,
      addressLine: loc.line,
      city: loc.city,
      state: loc.state,
      zip: loc.zip,
      website: httpUrl(fields.website),
      facilityType: "unconfirmed",
      timezone: stateTimeZone(loc.state),
      provenance: "import",
    };
    const existing = findFacility(db, input);
    if (existing) return existing;
    // Same org as brand/parent at the same city (and compatible street).
    const related = db
      .prepare(
        `SELECT id, address_line FROM facilities WHERE (brand_org_id = ? OR parent_org_id = ?) AND lower(city) = lower(?) AND COALESCE(lower(state),'') = COALESCE(lower(?),'')`,
      )
      .all(orgId, orgId, loc.city ?? "", loc.state ?? null) as { id: string; address_line: string | null }[];
    const compatible = related.filter((r) => !r.address_line || !loc.line || normalizeStreet(r.address_line) === normalizeStreet(loc.line));
    if (compatible.length === 1) return compatible[0].id;
    if (!create) return null;
    const id = upsertFacility(db, input);
    ctx.createdFacilities.add(id);
    return id;
  }
  const facs = db
    .prepare(`SELECT id FROM facilities WHERE operator_org_id = ? OR brand_org_id = ? OR parent_org_id = ?`)
    .all(orgId, orgId, orgId) as { id: string }[];
  if (facs.length === 1) return facs[0].id;
  if (facs.length > 1 || !create) return null;
  const id = upsertFacility(db, {
    name: facilityName(fields, org.name, loc),
    operatorOrgId: orgId,
    website: httpUrl(fields.website),
    facilityType: "unconfirmed",
    provenance: "import",
  });
  ctx.createdFacilities.add(id);
  return id;
}

/** Which tabs need a facility, and whether the import may create one. */
function facilityPolicy(tab: ImportTab, fields: Fields): { want: boolean; create: boolean } {
  const loc = rowLocation(fields);
  const hasLoc = !!(loc.line || loc.city);
  switch (tab) {
    case "customer_sites":
      return { want: hasLoc, create: hasLoc };
    case "salesforce_rows":
      return { want: false, create: false };
    case "call_list":
    case "call_notes":
      return { want: true, create: true };
    case "contact_evidence":
      return { want: true, create: hasLoc || !!(fields.phone || fields.directPhone) };
    default:
      return { want: false, create: false };
  }
}

function resolveTarget(
  ctx: CommitCtx,
  tab: ImportTab,
  fields: Fields,
  decision: Decision,
  sourceId: string,
): { orgId: string | null; facilityId: string | null; createdOrg: boolean } | null {
  const db = ctx.db;
  const name = fields.accountName ?? fields.siteName ?? null;
  const policy = facilityPolicy(tab, fields);
  if (decision.action === "skip") return null;
  if (decision.action === "link") {
    if (decision.facilityId) {
      let orgId = decision.orgId ?? facilityOrg(db, decision.facilityId);
      if (!orgId && name) {
        orgId = upsertOrganization(db, { name, domain: normalizeDomain(fields.domain ?? fields.website ?? null), website: httpUrl(fields.website), provenance: "import", sourceId });
        db.prepare(`UPDATE facilities SET operator_org_id = COALESCE(operator_org_id, ?), updated_at = ? WHERE id = ?`).run(orgId, ctx.ts, decision.facilityId);
      }
      return { orgId, facilityId: decision.facilityId, createdOrg: false };
    }
    if (!decision.orgId) return null;
    const facilityId = policy.want ? facilityForOrg(ctx, decision.orgId, fields, policy.create) : null;
    return { orgId: decision.orgId, facilityId, createdOrg: false };
  }
  // new
  if (!name) return null;
  const domain = normalizeDomain(fields.domain ?? fields.website ?? null);
  const existed = findOrganization(db, { name, domain });
  const orgId = upsertOrganization(db, { name, domain, website: httpUrl(fields.website), provenance: "import", sourceId });
  const facilityId = policy.want ? facilityForOrg(ctx, orgId, fields, policy.create) : null;
  return { orgId, facilityId, createdOrg: !existed };
}

function observedAt(fields: Fields, timeZone: string, ts: string, now: Date): string {
  const d = parseImportDate(fields.date, timeZone);
  return d && d.getTime() <= now.getTime() + 86400000 ? d.toISOString() : ts;
}

function facilityTz(db: DB, facilityId: string | null): string {
  if (!facilityId) return "America/Los_Angeles";
  const r = db.prepare(`SELECT timezone FROM facilities WHERE id = ?`).get(facilityId) as { timezone: string } | undefined;
  return r?.timezone ?? "America/Los_Angeles";
}

function ensureInternalCustomerReference(db: DB, orgId: string, orgName: string, sourceId: string, ts: string): void {
  const key = `internal_customer|crm|${orgId}`;
  const id = stableId("ref", key);
  db.prepare(
    `INSERT INTO formic_references (id, dedupe_key, kind, title, org_id, url, task, limits, basis, internal_only, source_id, created_at)
     VALUES (?, ?, 'internal_customer', ?, ?, NULL, NULL, ?, 'crm_import', 1, ?, ?) ON CONFLICT(dedupe_key) DO NOTHING`,
  ).run(
    id,
    key,
    `${orgName} — Formic customer (CRM)`,
    orgId,
    "Internal CRM record for rep use. Confirm the deployment and any introduction with the account owner before mentioning it.",
    sourceId,
    ts,
  );
  const refId = (db.prepare(`SELECT id FROM formic_references WHERE dedupe_key = ?`).get(key) as { id: string }).id;
  db.prepare(
    `INSERT INTO formic_reference_targets (reference_id, org_id, relevance) VALUES (?, ?, 'Existing customer account') ON CONFLICT(reference_id, org_id) DO NOTHING`,
  ).run(refId, orgId);
}

function applyCustomerRow(
  ctx: CommitCtx,
  tab: ImportTab,
  raw: RawRow,
  mapping: FieldMapping,
  fields: Fields,
  orgId: string,
  facilityId: string | null,
  sourceId: string,
): void {
  const db = ctx.db;
  const org = orgRow(db, orgId);
  if (!org) return;
  const typeText = fields.accountType ?? null;
  const flags = (mapping.accountType ?? []).map((h) => ({ header: h, value: raw[h] ?? "" }));
  const customer = isCustomerRow(tab, typeText, flags);
  const prospect = !customer && isProspectRow(typeText);
  const owner = fields.owner ? truncate(squish(fields.owner), 120) : null;

  if (customer) {
    if (org.crm_status !== "customer") ctx.customersMarked.add(orgId);
    db.prepare(`UPDATE organizations SET crm_status = 'customer', account_owner = COALESCE(?, account_owner), updated_at = ? WHERE id = ?`).run(owner, ctx.ts, orgId);
    ensureInternalCustomerReference(db, orgId, org.name, sourceId, ctx.ts);
  } else {
    if (prospect && org.crm_status === "unknown") db.prepare(`UPDATE organizations SET crm_status = 'prospect', updated_at = ? WHERE id = ?`).run(ctx.ts, orgId);
    if (owner) db.prepare(`UPDATE organizations SET account_owner = COALESCE(account_owner, ?), updated_at = ? WHERE id = ?`).run(owner, ctx.ts, orgId);
  }
  if (facilityId) {
    if (customer) {
      db.prepare(`UPDATE facilities SET crm_status = 'customer', account_owner = COALESCE(?, account_owner), updated_at = ? WHERE id = ?`).run(owner, ctx.ts, facilityId);
    } else if (owner) {
      db.prepare(`UPDATE facilities SET account_owner = COALESCE(account_owner, ?), updated_at = ? WHERE id = ?`).run(owner, ctx.ts, facilityId);
    }
  }
  // The CRM's account name is another name for this organization (the raw row stays in import_rows).
  if (fields.accountName && normalizeOrgName(fields.accountName) !== org.normalized_name) addAlias(db, orgId, fields.accountName, "import", sourceId);
  fillOrgWeb(db, orgId, fields, ctx.ts);

  const name = fields.accountName ?? org.name;
  const ownerText = owner ? ` (owner: ${owner})` : "";
  const claim = customer
    ? `Formic CRM lists ${name} as a customer${ownerText}.`
    : typeText
      ? `Formic CRM lists ${name} as "${truncate(typeText, 60)}"${ownerText}.`
      : `Formic CRM has a row for ${name}${ownerText}.`;
  addEvidence(db, {
    subjectType: "organization",
    subjectId: orgId,
    field: "crm",
    claim,
    value: customer ? "customer" : prospect ? "prospect" : "listed",
    status: "rep_confirmed",
    sourceId,
    observedAt: observedAt(fields, facilityTz(db, facilityId), ctx.ts, ctx.now),
    provenance: "import",
  });
  if (fields.notes) {
    addEvidence(db, {
      subjectType: facilityId ? "facility" : "organization",
      subjectId: facilityId ?? orgId,
      field: "crm",
      claim: `CRM note: ${fields.notes}`,
      value: "note",
      status: "hypothesis",
      sourceId,
      observedAt: observedAt(fields, facilityTz(db, facilityId), ctx.ts, ctx.now),
      provenance: "import",
    });
  }
}

/** Phone numbers on a row -> phones + routes (provenance import). Never re-activates a disconnected number. */
function applyPhones(
  ctx: CommitCtx,
  mapping: FieldMapping,
  fields: Fields,
  t: { facilityId: string; orgId: string | null; contactId: string | null },
  ev: { realSourceId: string | null; fallbackSourceId: string; observedAt: string; sourceDate: string | null; sheetName: string; rowNumber: number },
): void {
  const db = ctx.db;
  const entries: { raw: string; header: string; typeText: string | null }[] = [];
  if (fields.phone) entries.push({ raw: fields.phone, header: (mapping.phone ?? [""])[0], typeText: fields.phoneType ?? null });
  if (fields.directPhone) entries.push({ raw: fields.directPhone, header: (mapping.directPhone ?? ["direct"])[0], typeText: null });
  for (const e of entries) {
    // A cell may hold several numbers ("510-555-0101 / 510-555-0102"): take each valid one.
    const parts = e.raw.split(/\s*(?:[/;|]|\bor\b)\s*/i).filter(Boolean);
    for (const part of parts) {
      const parsed = parsePhone(part);
      if (!parsed) continue;
      const cls = classifyPhone(e.typeText, e.typeText ? "" : e.header);
      const personal = cls.personal && !!t.contactId;
      const evidenceId = addEvidence(db, {
        subjectType: "facility",
        subjectId: t.facilityId,
        field: "phone",
        claim: `${parsed.display} listed as ${cls.label.replace(" (imported)", "").toLowerCase()} in ${ev.sheetName} (row ${ev.rowNumber}).`,
        value: parsed.e164,
        status: ev.realSourceId ? "published" : "hypothesis",
        sourceId: ev.realSourceId ?? ev.fallbackSourceId,
        observedAt: ev.observedAt,
        provenance: "import",
      });
      const phoneId = upsertPhone(db, {
        raw: part,
        kind: cls.kind,
        facilityId: t.facilityId,
        orgId: t.orgId,
        provenance: "import",
        evidenceId,
        sourceDate: ev.sourceDate,
      });
      if (!phoneId) continue;
      upsertRoute(db, {
        facilityId: t.facilityId,
        contactId: personal ? t.contactId : null,
        phoneId,
        routeType: cls.routeType,
        label: cls.label,
        provenance: "import",
        // Only a real web source is linked to the route (an import:// identifier is not a page Nick can open).
        evidenceId: ev.realSourceId ? evidenceId : null,
        sourceDate: ev.sourceDate,
      });
    }
  }
}

function applyContact(
  ctx: CommitCtx,
  fields: Fields,
  t: { facilityId: string | null; orgId: string | null },
  ev: { sourceId: string; published: boolean; observedAt: string; context: string },
): string | null {
  const db = ctx.db;
  const name = fields.contactName ? truncate(squish(fields.contactName), 120) : null;
  const title = fields.title ? truncate(squish(fields.title), 120) : null;
  if (!name && !title) return null;
  if (!t.facilityId && !t.orgId) return null;
  const email = cleanEmail(fields.email);
  const base = {
    facilityId: t.facilityId,
    orgId: t.orgId,
    fullName: name,
    title: name ? title : null,
    targetRole: name ? null : title,
    roleCategory: classifyRole(title),
    provenance: "import" as const,
    email,
    emailStatus: email ? (ev.published ? "published" : "unverified") : null,
  };
  const contactId = upsertContact(db, base);
  const evidenceId = addEvidence(db, {
    subjectType: "contact",
    subjectId: contactId,
    field: name ? "contact_name" : "target_role",
    claim: name ? `${name}${title ? `, ${title}` : ""} — ${ev.context}.` : `Target role ${title} — ${ev.context}.`,
    value: name ?? title,
    status: ev.published ? "published" : "hypothesis",
    quote: fields.claim ?? null,
    sourceId: ev.sourceId,
    observedAt: ev.observedAt,
    provenance: "import",
  });
  upsertContact(db, { ...base, evidenceId });
  if (email && t.facilityId) {
    upsertRoute(db, { facilityId: t.facilityId, contactId, email, routeType: "email", label: "Email (imported)", provenance: "import", sourceDate: null });
  }
  return contactId;
}

const LEAD_RANK: Record<LeadStatus, number> = { new: 0, attempted: 1, engaged: 2, meeting_booked: 3, disqualified: 3 };

function applyCallNote(
  ctx: CommitCtx,
  row: ImportRowRecord,
  fields: Fields,
  t: { facilityId: string | null; orgId: string | null },
  sourceId: string,
): void {
  const db = ctx.db;
  const tz = facilityTz(db, t.facilityId);
  const outcome: CallOutcome | null = mapOutcome(fields.outcome);
  const date = parseImportDate(fields.date, tz);
  const validDate = date && date.getTime() <= ctx.now.getTime() + 86400000 ? date : null;
  const noteText = [fields.notes, fields.nextStep ? `Next step: ${fields.nextStep}` : null].filter(Boolean).join(" · ");
  const isNew = !ctx.committedBefore.has(row.id);

  if (t.facilityId && outcome && validDate) {
    const contactId = applyContact(ctx, fields, t, { sourceId, published: false, observedAt: validDate.toISOString(), context: "named in imported call notes" });
    const meta = CALL_OUTCOMES.find((o) => o.value === outcome)!;
    const dialed = fields.phone ? (parsePhone(fields.phone)?.display ?? null) : null;
    const notes = truncate(`(CRM import) ${noteText || meta.label}`, 2000);
    const res = db
      .prepare(
        `INSERT INTO call_activities (id, idempotency_key, facility_id, org_id, campaign_id, call_block_id, contact_id, route_id, phone_id, dialed_number,
           outcome, reached_person, answered_by, answered_by_contact_id, wrong_person, number_disconnected, has_referral, has_follow_up, opened_next_step,
           notes, learned, disqualify_reason, dnc_requested, completed_follow_up_id, occurred_at, created_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, ?, ?, ?, NULL, NULL, 0, 0, 0, 0, 0, ?, NULL, NULL, 0, NULL, ?, ?)
         ON CONFLICT(idempotency_key) DO NOTHING`,
      )
      .run(newId("act"), `${IMPORTED_ACTIVITY_PREFIX}${row.row_hash}`, t.facilityId, t.orgId, contactId, dialed, outcome, meta.reachedPerson ? 1 : 0, notes, validDate.toISOString(), ctx.ts);
    if (res.changes > 0) {
      ctx.callNotesImported++;
      // A booked meeting or a disqualification closes the lead (kept out of the active queue), as a saved call does.
      // The rank guard means an import never moves a lead backwards or swaps one closed status for the other.
      const target: LeadStatus =
        outcome === "meeting_booked" ? "meeting_booked" : outcome === "disqualified" ? "disqualified" : meta.reachedPerson ? "engaged" : "attempted";
      const cur = (db.prepare(`SELECT lead_status FROM facilities WHERE id = ?`).get(t.facilityId) as { lead_status: LeadStatus }).lead_status;
      if (LEAD_RANK[cur] < LEAD_RANK[target]) db.prepare(`UPDATE facilities SET lead_status = ?, updated_at = ? WHERE id = ?`).run(target, ctx.ts, t.facilityId);
    }
    return;
  }
  // Not a clear, dated outcome: keep it as a note on the facility (or the organization).
  const subjectId = t.facilityId ?? t.orgId;
  if (!subjectId) return;
  const when = validDate ? isoDate(validDate, tz) : "undated";
  const body = [fields.outcome ? `Outcome: ${fields.outcome}` : null, fields.contactName ?? fields.title ?? null, noteText || null].filter(Boolean).join(" · ");
  if (!body) return;
  addEvidence(db, {
    subjectType: t.facilityId ? "facility" : "organization",
    subjectId,
    field: "crm",
    claim: `Imported call note (${when}): ${body}`,
    value: "call_note",
    status: "hypothesis",
    sourceId,
    observedAt: validDate ? validDate.toISOString() : ctx.ts,
    provenance: "import",
  });
  if (isNew) ctx.callNotesImported++;
}

function validateResolutions(db: DB, resolutions: ImportCommitRequest["resolutions"], rowIds: Set<string>): void {
  for (const [rowId, r] of Object.entries(resolutions ?? {})) {
    if (!rowIds.has(rowId)) continue;
    if (r.action !== "link") continue;
    if (!r.facilityId && !r.orgId) throw badRequest("Choose a facility or organization to link, or pick New / Skip.", { importRowId: rowId });
    if (r.facilityId && !db.prepare(`SELECT 1 FROM facilities WHERE id = ?`).get(r.facilityId)) throw badRequest("Linked facility not found", { importRowId: rowId, facilityId: r.facilityId });
    if (r.orgId && !db.prepare(`SELECT 1 FROM organizations WHERE id = ?`).get(r.orgId)) throw badRequest("Linked organization not found", { importRowId: rowId, orgId: r.orgId });
  }
}

/**
 * Apply a previewed import. Idempotent: committing the same import again returns the first result, and
 * re-importing the same export converges on the same records (rows, orgs, sites, contacts, routes, history).
 */
export async function commitImport(db: DB, importId: string, req: ImportCommitRequest, now: Date = new Date()): Promise<ImportCommitResult> {
  const imp = db.prepare(`SELECT * FROM imports WHERE id = ?`).get(importId) as ImportRecord | undefined;
  if (!imp) throw notFound("Import");
  const summary = parseJson<ImportSummary | null>(imp.summary_json, null);
  if (!summary?.sheets) throw badRequest("This import has no preview to commit. Upload the file again.");
  if (imp.status === "committed" && summary.result) return summary.result;
  const allRowIds = new Set(summary.sheets.flatMap((s) => s.rowIds));
  validateResolutions(db, req.resolutions ?? {}, allRowIds);

  const ts = nowIso(now);
  const ctx: CommitCtx = {
    db,
    ts,
    now,
    committedBefore: new Set(),
    orgs: new Set(),
    facilities: new Set(),
    customersMarked: new Set(),
    createdFacilities: new Set(),
    callNotesImported: 0,
    importMeta: new Map(),
    sources: new Map(),
  };

  const result = db.transaction((): ImportCommitResult => {
    // A concurrent duplicate submit may have committed meanwhile.
    const cur = db.prepare(`SELECT status, summary_json FROM imports WHERE id = ?`).get(importId) as { status: string; summary_json: string | null };
    const curSummary = parseJson<ImportSummary | null>(cur.summary_json, null);
    if (cur.status === "committed" && curSummary?.result) return curSummary.result;

    ctx.committedBefore = committedRowIds(db);
    const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const contactsBefore = count("contacts");
    const routesBefore = count("contact_routes");
    const getRow = db.prepare(`SELECT * FROM import_rows WHERE id = ?`);
    const setLink = db.prepare(`UPDATE import_rows SET org_id = COALESCE(?, org_id), facility_id = COALESCE(?, facility_id), match_status = ? WHERE id = ?`);
    const processed = new Set<string>();
    let rowsDuplicate = 0;

    const sheets = [...summary.sheets].sort((a, b) => TAB_ORDER.indexOf(a.tab) - TAB_ORDER.indexOf(b.tab));
    for (const sheet of sheets) {
      for (const rowId of sheet.rowIds) {
        if (processed.has(rowId)) continue;
        processed.add(rowId);
        if (ctx.committedBefore.has(rowId)) rowsDuplicate++;
        const row = getRow.get(rowId) as ImportRowRecord | undefined;
        if (!row || sheet.tab === "other") continue;
        const raw = parseJson<RawRow>(row.raw_json, {});
        const fields = extractFields(raw, sheet.mapping);
        const sheetName = parseJson<{ sheet?: string }>(row.mapped_json, {}).sheet ?? sheet.sheetName;
        const srcId = sheetSource(ctx, row, sheetName);
        const decision = decide(row, req.resolutions?.[rowId]);
        const target = resolveTarget(ctx, sheet.tab, fields, decision, srcId);
        if (!target || (!target.orgId && !target.facilityId)) continue;
        if (target.orgId) ctx.orgs.add(target.orgId);
        if (target.facilityId) ctx.facilities.add(target.facilityId);
        const created = target.createdOrg || (!!target.facilityId && ctx.createdFacilities.has(target.facilityId));
        setLink.run(target.orgId, target.facilityId, created ? "created" : "matched", row.id);

        const tz = facilityTz(db, target.facilityId);
        const obs = observedAt(fields, tz, ts, now);
        const parsedDate = parseImportDate(fields.date, tz);
        // The calendar day of the row in its own zone (a 7:30 PM call note is that day, not the next UTC day).
        const sourceDate = parsedDate && parsedDate.getTime() <= now.getTime() + 86400000 ? isoDate(parsedDate, tz) : null;

        switch (sheet.tab) {
          case "customer_sites":
          case "salesforce_rows": {
            if (target.orgId) applyCustomerRow(ctx, sheet.tab, raw, sheet.mapping, fields, target.orgId, target.facilityId, srcId);
            break;
          }
          case "call_list": {
            if (!target.facilityId) break;
            const realUrl = httpUrl(fields.sourceUrl);
            const realSourceId = realUrl
              ? upsertSource(db, { url: realUrl, provider: "import", provenance: "import", publishedAt: sourceDate, retrievedAt: ts })
              : null;
            const contactId = applyContact(ctx, fields, target, {
              sourceId: realSourceId ?? srcId,
              published: !!realSourceId,
              observedAt: obs,
              context: `listed in the imported call list`,
            });
            applyPhones(ctx, sheet.mapping, fields, { facilityId: target.facilityId, orgId: target.orgId, contactId }, {
              realSourceId,
              fallbackSourceId: srcId,
              observedAt: obs,
              sourceDate,
              sheetName,
              rowNumber: row.row_number,
            });
            if (realSourceId && !fields.phone && !fields.directPhone && !contactId) {
              addEvidence(db, {
                subjectType: "facility",
                subjectId: target.facilityId,
                field: "other",
                claim: `Source cited for ${fields.siteName ?? fields.accountName ?? "this site"} in the imported call list.`,
                status: "published",
                sourceId: realSourceId,
                observedAt: obs,
                provenance: "import",
              });
            }
            if (fields.notes) {
              addEvidence(db, {
                subjectType: "facility",
                subjectId: target.facilityId,
                field: "crm",
                claim: `Call list note: ${fields.notes}`,
                value: "note",
                status: "hypothesis",
                sourceId: srcId,
                observedAt: obs,
                provenance: "import",
              });
            }
            break;
          }
          case "contact_evidence": {
            const realUrl = httpUrl(fields.sourceUrl);
            const sourceId = realUrl
              ? upsertSource(db, { url: realUrl, title: null, provider: "import", provenance: "import", publishedAt: sourceDate, retrievedAt: ts })
              : rowSource(ctx, row, sheetName);
            const published = !!realUrl;
            const contactId = applyContact(ctx, fields, target, {
              sourceId,
              published,
              observedAt: obs,
              context: realUrl ? `cited in imported contact evidence` : `listed in imported contact evidence (no source link)`,
            });
            const claimText = fields.claim ?? fields.notes ?? null;
            if (claimText && !contactId) {
              addEvidence(db, {
                subjectType: target.facilityId ? "facility" : "organization",
                subjectId: (target.facilityId ?? target.orgId)!,
                field: "other",
                claim: claimText,
                status: published ? "published" : "hypothesis",
                quote: fields.claim ?? null,
                sourceId,
                observedAt: obs,
                provenance: "import",
              });
            }
            if (target.facilityId) {
              applyPhones(ctx, sheet.mapping, fields, { facilityId: target.facilityId, orgId: target.orgId, contactId }, {
                realSourceId: realUrl ? sourceId : null,
                fallbackSourceId: sourceId,
                observedAt: obs,
                sourceDate,
                sheetName,
                rowNumber: row.row_number,
              });
            }
            break;
          }
          case "call_notes": {
            applyCallNote(ctx, row, fields, target, srcId);
            break;
          }
        }
      }
    }

    const unknownOwnership = [...ctx.orgs].filter((id) => orgRow(db, id)?.crm_status === "unknown").length;
    const res: ImportCommitResult = {
      importId,
      rowsStored: processed.size - rowsDuplicate,
      rowsDuplicate,
      orgsLinked: ctx.orgs.size,
      facilitiesLinked: ctx.facilities.size,
      customersMarked: ctx.customersMarked.size,
      contactsCreated: count("contacts") - contactsBefore,
      routesCreated: count("contact_routes") - routesBefore,
      callNotesImported: ctx.callNotesImported,
      unknownOwnership,
    };
    const nextSummary: ImportSummary = { ...summary, result: res };
    db.prepare(`UPDATE imports SET status = 'committed', committed_at = ?, summary_json = ? WHERE id = ?`).run(ts, JSON.stringify(nextSummary), importId);
    audit(db, "import", importId, "commit", res);
    return res;
  }).immediate();

  // Territory checks for sites the import created (address/ZIP rules; no network). Best effort.
  if (ctx.createdFacilities.size) {
    try {
      const cfg = getActiveTerritory(db);
      for (const id of ctx.createdFacilities) {
        try {
          await applyTerritory(db, id, cfg, null);
        } catch {
          /* territory module unavailable: the site stays "unverified" */
        }
      }
    } catch {
      /* no territory configured yet */
    }
  }
  // Credibility review for the sites the import touched (imported sites are curated; a CRM site at a research
  // site's address is linked, never merged). Never fails the import: the next run or bootstrap applies the rules.
  if (ctx.facilities.size) revalidateAfterWrite(db, now, { facilityIds: [...ctx.facilities] });
  return result;
}
