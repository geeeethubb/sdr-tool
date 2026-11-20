/**
 * Tab recognition and header-mapping heuristics for CRM workbooks / CSV exports.
 *
 * Tabs: Customer sites, Salesforce rows, Call list, Contact evidence, Call notes (names matched case-insensitively
 * and fuzzily). Headers are mapped to canonical fields; the mapping is shown in the import preview so Nick can see
 * exactly which column fed which field.
 */

export type ImportTab = "customer_sites" | "salesforce_rows" | "call_list" | "contact_evidence" | "call_notes" | "other";

export const IMPORT_TABS: Exclude<ImportTab, "other">[] = ["customer_sites", "salesforce_rows", "call_list", "contact_evidence", "call_notes"];

export const TAB_LABEL: Record<ImportTab, string> = {
  customer_sites: "Customer sites",
  salesforce_rows: "Salesforce rows",
  call_list: "Call list",
  contact_evidence: "Contact evidence",
  call_notes: "Call notes",
  other: "Unrecognized tab",
};

export type CanonicalField =
  | "accountName"
  | "siteName"
  | "address"
  | "city"
  | "state"
  | "zip"
  | "phone"
  | "directPhone"
  | "phoneType"
  | "website"
  | "domain"
  | "owner"
  | "accountType"
  | "contactName"
  | "firstName"
  | "lastName"
  | "title"
  | "email"
  | "sourceUrl"
  | "claim"
  | "notes"
  | "nextStep"
  | "outcome"
  | "date"
  | "salesforceId";

/** Fields listed in the preview mapping (firstName/lastName fold into contactName). */
export const PREVIEW_FIELDS: CanonicalField[] = [
  "accountName",
  "siteName",
  "address",
  "city",
  "state",
  "zip",
  "phone",
  "directPhone",
  "phoneType",
  "website",
  "domain",
  "owner",
  "accountType",
  "contactName",
  "title",
  "email",
  "sourceUrl",
  "claim",
  "notes",
  "nextStep",
  "outcome",
  "date",
  "salesforceId",
];

/** canonical field -> source column header(s). */
export type FieldMapping = Partial<Record<CanonicalField, string[]>>;

export function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

const TAB_PATTERNS: [Exclude<ImportTab, "other">, RegExp][] = [
  ["call_notes", /\bcalls? (notes?|log|logs|history|activit(y|ies))\b|^(notes|call log|activity|activities|history)$/],
  ["contact_evidence", /\bcontacts? (evidence|sources?|citations?|research)\b|^(evidence|citations?|sources|contacts?)$/],
  ["customer_sites", /\bcustomers? (sites?|locations?|list|base|accounts?|plants?)\b|^customers?$/],
  ["salesforce_rows", /\b(salesforce|sfdc)\b|\bcrm (rows|export|accounts?)\b/],
  ["call_list", /\b(call|calling|dial) (list|sheet|targets?|queue)\b|^(targets|prospects?|call targets)$/],
];

/** Recognize a tab key from a sheet name, a CSV file name or a form value (tab key or label). */
export function recognizeTabName(name: string | null | undefined): Exclude<ImportTab, "other"> | null {
  if (!name) return null;
  const n = normalizeHeader(name.replace(/\.(csv|tsv|txt|xlsx)$/i, ""));
  if (!n) return null;
  for (const key of IMPORT_TABS) if (n === normalizeHeader(key)) return key;
  for (const [key, re] of TAB_PATTERNS) if (re.test(n)) return key;
  return null;
}

/**
 * Header-based fallback when a name is not recognized. Never infers "customer_sites": only an explicitly named
 * customer tab marks every row as a customer, so a mystery sheet can never turn accounts into customers.
 */
export function inferTabFromHeaders(headers: string[]): Exclude<ImportTab, "other" | "customer_sites"> | null {
  const m = mapHeaders(headers, "other");
  const has = (f: CanonicalField) => !!m[f]?.length;
  if (has("outcome")) return "call_notes";
  if (has("sourceUrl") && (has("contactName") || has("title") || has("claim"))) return "contact_evidence";
  if (has("salesforceId") || has("owner") || has("accountType")) return "salesforce_rows";
  if (has("phone") || has("directPhone")) return "call_list";
  return null;
}

export function recognizeTab(sheetName: string, headers: string[], hint?: string | null): ImportTab {
  return recognizeTabName(hint) ?? recognizeTabName(sheetName) ?? inferTabFromHeaders(headers) ?? "other";
}

/* ------------------------------------------------------------------ */
/* Headers                                                             */
/* ------------------------------------------------------------------ */

interface Synonyms {
  exact: string[];
  contains: string[];
}

const SYNONYMS: Record<CanonicalField, Synonyms> = {
  accountName: {
    exact: ["account name", "account", "company", "company name", "customer name", "customer", "organization", "organization name", "org", "org name", "business", "business name", "operator", "brand", "account name customer"],
    contains: ["account name", "company name", "customer name", "organization name"],
  },
  siteName: {
    exact: ["site", "site name", "facility", "facility name", "plant", "plant name", "location name", "location", "site location", "facility location"],
    contains: ["site name", "facility name", "plant name"],
  },
  address: {
    exact: ["address", "street", "street address", "address line 1", "address 1", "address1", "site address", "facility address", "plant address", "billing street", "shipping street", "mailing street", "site street"],
    contains: ["street", "address"],
  },
  city: { exact: ["city", "town", "site city", "billing city", "shipping city", "mailing city", "facility city"], contains: ["city"] },
  state: {
    exact: ["state", "st", "province", "state province", "region", "billing state province", "shipping state province", "billing state", "shipping state", "site state"],
    contains: ["state"],
  },
  zip: {
    exact: ["zip", "zip code", "zipcode", "postal code", "postcode", "postal", "billing zip postal code", "shipping zip postal code", "site zip"],
    contains: ["zip", "postal"],
  },
  phone: {
    exact: ["phone", "phone number", "main phone", "business phone", "office phone", "telephone", "tel", "main line", "main number", "switchboard", "company phone", "site phone", "plant phone", "published phone", "number", "phone 1", "public phone"],
    contains: ["phone", "telephone"],
  },
  directPhone: {
    exact: ["direct", "direct line", "direct phone", "direct dial", "direct number", "mobile", "mobile phone", "cell", "cell phone", "contact phone"],
    contains: ["direct", "mobile", "cell"],
  },
  phoneType: {
    exact: ["phone type", "number type", "route type", "line type", "phone kind", "route", "phone label"],
    contains: ["phone type", "route type", "number type"],
  },
  website: {
    exact: ["website", "web site", "web", "homepage", "company website", "url", "web address", "site url", "website url"],
    contains: ["website"],
  },
  domain: { exact: ["domain", "email domain", "web domain", "company domain", "website domain"], contains: ["domain"] },
  owner: {
    exact: ["owner", "account owner", "account owner name", "owner name", "rep", "sales rep", "territory rep", "account manager", "account executive", "ae", "salesperson", "assigned to", "crm owner"],
    contains: ["owner", "rep"],
  },
  accountType: {
    exact: ["type", "account type", "customer type", "status", "account status", "customer status", "relationship", "stage", "lifecycle stage", "is customer", "crm status", "customer"],
    contains: ["account type", "customer status", "account status", "customer type"],
  },
  contactName: {
    exact: ["contact", "contact name", "name", "full name", "person", "contact person", "primary contact", "contact full name", "who"],
    contains: ["contact name"],
  },
  firstName: { exact: ["first name", "first", "given name", "contact first name"], contains: ["first name"] },
  lastName: { exact: ["last name", "last", "surname", "family name", "contact last name"], contains: ["last name"] },
  title: {
    exact: ["title", "job title", "role", "position", "contact title", "target role", "job role", "role title", "designation"],
    contains: ["title", "role"],
  },
  email: { exact: ["email", "e mail", "email address", "contact email", "work email", "mail"], contains: ["email", "e mail"] },
  sourceUrl: {
    exact: ["source", "source url", "source link", "evidence url", "evidence link", "citation", "citation url", "reference", "reference url", "link", "source page"],
    contains: ["source", "citation", "evidence url", "evidence link"],
  },
  claim: {
    exact: ["claim", "evidence", "finding", "fact", "quote", "excerpt", "snippet", "what it shows", "what it says", "evidence text", "supporting text"],
    contains: ["evidence", "quote", "claim"],
  },
  notes: {
    exact: ["notes", "note", "comments", "comment", "description", "details", "summary", "call notes", "what we learned", "learned", "remarks", "memo"],
    contains: ["note", "comment"],
  },
  nextStep: {
    exact: ["next step", "next steps", "next action", "follow up", "followup", "follow up action", "next"],
    contains: ["next step", "follow up", "next action"],
  },
  outcome: {
    exact: ["outcome", "call outcome", "result", "call result", "disposition", "call disposition", "call status"],
    contains: ["outcome", "disposition"],
  },
  date: {
    exact: ["date", "call date", "activity date", "date called", "called on", "created date", "created", "last activity", "last activity date", "when", "date time", "timestamp", "verified", "verified on", "retrieved", "source date", "as of"],
    contains: ["date"],
  },
  salesforceId: {
    exact: ["salesforce id", "sfdc id", "account id", "record id", "id", "18 digit id", "case safe id", "sf id", "salesforce account id"],
    contains: ["salesforce id", "sfdc"],
  },
};

/** Tab-specific synonyms that take precedence over the generic ones. */
const TAB_EXTRAS: Partial<Record<ImportTab, Partial<Record<CanonicalField, string[]>>>> = {
  customer_sites: { accountName: ["name", "customer"], siteName: ["site", "location"] },
  salesforce_rows: { accountName: ["name", "account name"] },
  call_notes: { outcome: ["status", "result"] },
  contact_evidence: { sourceUrl: ["url", "link", "source"] },
};

/** Fields that may draw on more than one column. */
const MULTI_COLUMN: Partial<Record<CanonicalField, number>> = { accountType: 2, notes: 2 };

/** Fields irrelevant to a tab are not mapped there (keeps e.g. a call-notes "Status" column on the outcome). */
const TAB_EXCLUDES: Partial<Record<ImportTab, CanonicalField[]>> = {
  call_notes: ["accountType"],
};

function phraseIn(header: string, phrase: string): boolean {
  return (" " + header + " ").includes(" " + phrase + " ");
}

/** Map source headers to canonical fields (greedy by match strength; each column feeds one field). */
export function mapHeaders(headers: string[], tab: ImportTab): FieldMapping {
  const norm = headers.map(normalizeHeader);
  const excluded = new Set(TAB_EXCLUDES[tab] ?? []);
  const scored: { field: CanonicalField; col: number; score: number }[] = [];
  for (const [field, syn] of Object.entries(SYNONYMS) as [CanonicalField, Synonyms][]) {
    if (excluded.has(field)) continue;
    const extras = TAB_EXTRAS[tab]?.[field] ?? [];
    norm.forEach((h, col) => {
      if (!h) return;
      let score = 0;
      const ei = extras.indexOf(h);
      if (ei >= 0) score = 120 - ei;
      const xi = syn.exact.indexOf(h);
      if (xi >= 0) score = Math.max(score, 100 - xi);
      if (!score) {
        const ci = syn.contains.findIndex((p) => phraseIn(h, p));
        if (ci >= 0) score = 50 - ci;
      }
      if (score > 0) scored.push({ field, col, score });
    });
  }
  scored.sort((a, b) => b.score - a.score || a.col - b.col);
  const usedCols = new Set<number>();
  const mapping: FieldMapping = {};
  for (const s of scored) {
    if (usedCols.has(s.col)) continue;
    const cur = mapping[s.field] ?? [];
    if (cur.length >= (MULTI_COLUMN[s.field] ?? 1)) continue;
    // A second column only joins on a strong (exact) match.
    if (cur.length && s.score < 80) continue;
    cur.push(headers[s.col]);
    mapping[s.field] = cur;
    usedCols.add(s.col);
  }
  // First + last name fold into the contact name when there is no single name column.
  if (!mapping.contactName && mapping.firstName && mapping.lastName) {
    mapping.contactName = [...mapping.firstName, ...mapping.lastName];
  }
  delete mapping.firstName;
  delete mapping.lastName;
  // A bare "Name" column on a sheet without any account/site column names the account, not a person.
  if (!mapping.accountName && !mapping.siteName && mapping.contactName?.length === 1 && ["name", "full name"].includes(normalizeHeader(mapping.contactName[0]))) {
    mapping.accountName = mapping.contactName;
    delete mapping.contactName;
  }
  // Keep multi-column fields in sheet order.
  for (const f of Object.keys(mapping) as CanonicalField[]) {
    if (f === "contactName") continue;
    mapping[f]!.sort((a, b) => headers.indexOf(a) - headers.indexOf(b));
  }
  return mapping;
}

/** Mapping as shown in the preview: canonical field -> "Column" / "First Name + Last Name" / null. */
export function previewMapping(m: FieldMapping): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const f of PREVIEW_FIELDS) out[f] = m[f]?.length ? m[f]!.join(" + ") : null;
  return out;
}

/* ------------------------------------------------------------------ */
/* Row values                                                          */
/* ------------------------------------------------------------------ */

export type RawRow = Record<string, string>;

/** Suffix used in raw rows for a cell's hyperlink target when it differs from the cell text. */
export const LINK_SUFFIX = " (link)";

const URL_FIELDS = new Set<CanonicalField>(["sourceUrl", "website"]);

/** Canonical values of a raw row (trimmed; empty fields omitted). */
export function extractFields(raw: RawRow, mapping: FieldMapping): Partial<Record<CanonicalField, string>> {
  const out: Partial<Record<CanonicalField, string>> = {};
  for (const [field, cols] of Object.entries(mapping) as [CanonicalField, string[]][]) {
    const parts = cols
      .map((c) => {
        const link = URL_FIELDS.has(field) ? raw[c + LINK_SUFFIX] : undefined;
        return (link ?? raw[c] ?? "").replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    if (!parts.length) continue;
    out[field] = field === "contactName" ? parts.join(" ") : parts.join(" · ");
  }
  return out;
}
