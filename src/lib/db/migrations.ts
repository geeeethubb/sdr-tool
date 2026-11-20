/**
 * SQLite schema for the Formic SDR Workbench.
 *
 * Conventions
 * - Primary keys are TEXT stable identifiers (see util/ids.ts). Entities derived from natural keys
 *   (facilities, organizations, phones, sources, imported rows) also carry a UNIQUE dedupe key so that
 *   re-running research, re-importing an export or retrying a save converges on one record.
 * - Timestamps are ISO-8601 UTC strings (`2026-11-18T19:05:00.000Z`). Local intent is stored separately
 *   as an IANA time zone (e.g. callbacks keep `due_at` UTC + `due_timezone`).
 * - Booleans are INTEGER 0/1.
 * - JSON columns end in `_json`.
 * - `provenance` = where a record came from: live | saved | fixture | import | manual | call | apollo.
 * - Evidence `status` = published | rep_confirmed | call_confirmed | hypothesis.
 *
 * Add new migrations by appending to MIGRATIONS; never edit an applied one.
 */
export const MIGRATIONS: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: "initial",
    sql: `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Editable territory configuration (zones with optional polygons, ZIPs, cities, neighborhoods).
CREATE TABLE IF NOT EXISTS territories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL,          -- TerritoryConfig
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Public sources (pages, filings, import files). One row per URL.
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,           -- for imports: import://<file-hash>/<tab>
  title TEXT,
  domain TEXT,
  provider TEXT NOT NULL,             -- claude | fetch | saved | import | fixture | manual | apollo | geocoder
  provenance TEXT NOT NULL,           -- live | saved | fixture | import | manual | apollo
  published_at TEXT,                  -- date the source itself shows, if any
  retrieved_at TEXT NOT NULL,         -- when we (or the saved research) retrieved it
  snippet TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  domain TEXT,                        -- primary website domain, lowercase, no www
  website TEXT,
  org_kind TEXT NOT NULL DEFAULT 'company', -- company | brand | operator | parent | formic_customer
  crm_status TEXT NOT NULL DEFAULT 'unknown', -- customer | prospect | unknown
  account_owner TEXT,                 -- territory rep / Salesforce owner when known from import or rep
  dnc INTEGER NOT NULL DEFAULT 0,     -- account-level do-not-contact, suppressed across campaigns
  dnc_reason TEXT,
  dnc_at TEXT,
  provenance TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_domain ON organizations(domain);

CREATE TABLE IF NOT EXISTS org_aliases (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  source_id TEXT REFERENCES sources(id),
  provenance TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(org_id, normalized_alias)
);
CREATE INDEX IF NOT EXISTS idx_alias_norm ON org_aliases(normalized_alias);

-- brand_of, operated_by, subsidiary_of, parent_of, manufactured_by, fulfilled_by, sells_through, customer_of_formic, related
CREATE TABLE IF NOT EXISTS org_relationships (
  id TEXT PRIMARY KEY,
  from_org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  to_org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  relation TEXT NOT NULL,
  status TEXT NOT NULL,               -- evidence status
  evidence_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(from_org_id, to_org_id, relation)
);

CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,    -- normalized street address+zip, else normalized operator+city
  name TEXT NOT NULL,                 -- display name, e.g. "Courage Production — Fairfield plant"
  operator_org_id TEXT REFERENCES organizations(id),
  brand_org_id TEXT REFERENCES organizations(id),
  parent_org_id TEXT REFERENCES organizations(id),
  address_line TEXT,
  city TEXT,
  state TEXT,
  zip TEXT,
  lat REAL,
  lng REAL,
  facility_type TEXT NOT NULL DEFAULT 'unconfirmed', -- production_plant | co_packer | distribution_center | fulfillment_center | brand_office | unconfirmed
  facility_type_status TEXT NOT NULL DEFAULT 'hypothesis',
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  website TEXT,
  territory_id TEXT REFERENCES territories(id),
  territory_status TEXT NOT NULL DEFAULT 'unverified', -- inside | outside | unverified
  territory_method TEXT NOT NULL DEFAULT 'none',       -- geocode | address | none
  territory_zone TEXT,
  territory_evidence TEXT,            -- human-readable explanation shown on detail view
  territory_checked_at TEXT,
  lead_status TEXT NOT NULL DEFAULT 'new', -- new | attempted | engaged | meeting_booked | disqualified
  provenance TEXT NOT NULL,           -- live | saved | fixture | import | manual
  is_demo INTEGER NOT NULL DEFAULT 0, -- labeled offline/demo record (kept separate from live results)
  crm_status TEXT NOT NULL DEFAULT 'unknown', -- customer | prospect | unknown (site-level CRM link)
  account_owner TEXT,
  first_researched_at TEXT,           -- first time research produced this facility (research-to-first-dial)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fac_operator ON facilities(operator_org_id);
CREATE INDEX IF NOT EXISTS idx_fac_territory ON facilities(territory_status);

-- product | pack_format | work_step | process  (process = ChemE filters: blending, filling, bottling, bagging...)
CREATE TABLE IF NOT EXISTS facility_tags (
  facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  status TEXT NOT NULL,               -- evidence status; manual handling/volume/staffing stay hypothesis until confirmed
  evidence_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (facility_id, kind, value)
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,    -- facility + normalized name, or facility + normalized target role for role-only contacts
  facility_id TEXT REFERENCES facilities(id) ON DELETE CASCADE,
  org_id TEXT REFERENCES organizations(id),
  full_name TEXT,                     -- NULL when only the target role is known; never invented
  title TEXT,
  target_role TEXT,                   -- e.g. "Packaging lead", "Plant manager", "Receptionist / switchboard"
  role_category TEXT NOT NULL DEFAULT 'other', -- packaging | plant_ops | engineering | warehouse | fulfillment | receptionist | executive | other
  status TEXT NOT NULL DEFAULT 'active',       -- active | left_company | retired
  provenance TEXT NOT NULL,           -- live | saved | fixture | import | manual | call | apollo
  evidence_id TEXT,
  referred_by_contact_id TEXT REFERENCES contacts(id),
  referred_by_text TEXT,              -- "Receptionist (unnamed)" when the referrer has no contact record
  referral_activity_id TEXT,
  email TEXT,
  email_status TEXT,                  -- published | apollo_verified | unverified
  apollo_person_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_fac ON contacts(facility_id);

-- Phone numbers are global: a confirmed disconnected number is retired for everyone.
-- A number's identity is (e164, extension): "main line x214" is its own number, distinct from the main switchboard.
-- extension '' = the line itself (no extension). Disconnecting the line itself also retires its extensions.
CREATE TABLE IF NOT EXISTS phone_numbers (
  id TEXT PRIMARY KEY,
  e164 TEXT NOT NULL,
  display TEXT NOT NULL,
  extension TEXT NOT NULL DEFAULT '', -- '' when none; read views map '' to null
  kind TEXT NOT NULL DEFAULT 'unknown', -- direct | switchboard | corporate | toll_free | mobile | unknown
  facility_id TEXT REFERENCES facilities(id),
  org_id TEXT REFERENCES organizations(id),
  status TEXT NOT NULL DEFAULT 'active', -- active | disconnected
  disconnected_at TEXT,
  disconnected_activity_id TEXT,
  provenance TEXT NOT NULL,
  evidence_id TEXT,
  source_date TEXT,                   -- date of the supporting source
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_phone_e164_ext ON phone_numbers(e164, extension);

-- A contact route pairs a contact (or the facility generally) with a phone/email/web route.
-- Wrong-person retires the contact–phone pairing only; other contacts can still use the same switchboard.
CREATE TABLE IF NOT EXISTS contact_routes (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,    -- facility|contact|phone|email
  facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  phone_id TEXT REFERENCES phone_numbers(id),
  email TEXT,
  web_url TEXT,
  route_type TEXT NOT NULL,           -- direct_line | facility_switchboard | corporate_office | referral | email | web_form
  label TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active | retired
  retired_reason TEXT,                -- wrong_person | disconnected | manual
  retired_at TEXT,
  retired_activity_id TEXT,
  provenance TEXT NOT NULL,
  evidence_id TEXT,
  source_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_route_fac ON contact_routes(facility_id);
CREATE INDEX IF NOT EXISTS idx_route_contact ON contact_routes(contact_id);
CREATE INDEX IF NOT EXISTS idx_route_phone ON contact_routes(phone_id);

-- Claim-level evidence: every claim keeps its source, date and status.
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,    -- subject|field|value|source
  subject_type TEXT NOT NULL,         -- organization | facility | contact | phone | relationship | brief | match
  subject_id TEXT NOT NULL,
  field TEXT NOT NULL,                -- address | phone | operator | brand | parent | facility_type | product | pack_format | work_step | process | contact_name | contact_title | target_role | relationship | capability | territory | crm | other
  claim TEXT NOT NULL,                -- plain-language claim
  value TEXT,
  status TEXT NOT NULL,               -- published | rep_confirmed | call_confirmed | hypothesis
  quote TEXT,                         -- verbatim supporting text from the source (untrusted data)
  source_id TEXT REFERENCES sources(id),
  observed_at TEXT NOT NULL,          -- source date (published_at ?? retrieved_at)
  provenance TEXT NOT NULL,
  run_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_subject ON evidence(subject_type, subject_id);

-- Research batch (the first job) and its runs. Ad-hoc research/discovery runs have batch_id NULL.
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL UNIQUE,          -- 'first_batch' (singleton)
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'defined', -- defined | running | completed | attention
  launched_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  batch_id TEXT REFERENCES batches(id),
  slot INTEGER,                       -- 1..6 for the first batch
  kind TEXT NOT NULL,                 -- company_research | discovery
  label TEXT NOT NULL,
  input_json TEXT NOT NULL,           -- CompanyResearchInput | DiscoveryInput
  depends_on_run_id TEXT REFERENCES runs(id),
  status TEXT NOT NULL DEFAULT 'defined', -- defined | queued | running | succeeded | partial | pending | blocked | failed | needs_selection
  status_reason TEXT,                 -- human-readable: why pending/blocked/failed/partial
  mode TEXT,                          -- live | saved | fixture (what produced the current outputs)
  provider TEXT,                      -- claude | fixture | none
  queries_json TEXT,                  -- exact queries executed (array of strings)
  criteria_json TEXT,                 -- discovery match criteria actually used
  reference_brief_id TEXT,            -- discovery: brief the search was derived from
  output_brief_id TEXT,               -- company research: brief produced
  saved_search_id TEXT,               -- discovery: saved search produced
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  lease_until TEXT,                   -- execution lease; a stale lease means the process died mid-run
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(batch_id, slot)
);

CREATE TABLE IF NOT EXISTS run_attempts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL,
  status TEXT NOT NULL,
  provider TEXT,
  queries_json TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE(run_id, attempt_no)
);

-- Sources a run looked at (for "persist each run's inputs, sources, outputs").
CREATE TABLE IF NOT EXISTS run_sources (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id),
  role TEXT NOT NULL DEFAULT 'result', -- result | fetched | seed | saved
  query TEXT,
  rank INTEGER,
  PRIMARY KEY (run_id, source_id)
);

CREATE TABLE IF NOT EXISTS briefs (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES runs(id),
  org_id TEXT REFERENCES organizations(id),
  facility_id TEXT REFERENCES facilities(id),   -- selected plant (NULL while awaiting site selection)
  query TEXT NOT NULL,                -- name or domain Nick entered / batch input
  status TEXT NOT NULL,               -- draft | needs_site_selection | ready | saved_only
  provenance TEXT NOT NULL,           -- live | saved | fixture
  as_of TEXT NOT NULL,                -- date of the research the brief is built from
  content_json TEXT NOT NULL,         -- BriefContent
  candidates_json TEXT,               -- facility ids offered when several sites match
  strongest_evidence_id TEXT,
  key_unknown TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_brief_org ON briefs(org_id);

-- Formic knowledge: internal customer reference, comparable public deployment, possible introduction.
CREATE TABLE IF NOT EXISTS formic_references (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,                 -- internal_customer | public_deployment | possible_introduction
  title TEXT NOT NULL,
  org_id TEXT REFERENCES organizations(id),
  url TEXT,
  task TEXT,                          -- matching task, e.g. "palletizing sealed deli cases"
  limits TEXT,                        -- limits of the comparison
  basis TEXT NOT NULL,                -- documented | rep_confirmed | public_story | crm_import | to_investigate
  internal_only INTEGER NOT NULL DEFAULT 0, -- internal customer info: label "for rep use"
  source_id TEXT REFERENCES sources(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS brief_references (
  brief_id TEXT NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  reference_id TEXT NOT NULL REFERENCES formic_references(id),
  relevance TEXT,
  PRIMARY KEY (brief_id, reference_id)
);

-- Saved searches (discovery queries) and their dated result sets.
CREATE TABLE IF NOT EXISTS saved_searches (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES runs(id),
  name TEXT NOT NULL,
  query_text TEXT NOT NULL,           -- original query as entered / derived
  input_kind TEXT NOT NULL,           -- industry | reference_company | workflow | plain | reference_brief | saved_records
  reference_brief_id TEXT REFERENCES briefs(id),
  reference_org_id TEXT REFERENCES organizations(id),
  criteria_json TEXT NOT NULL,        -- DiscoveryCriteria
  territory_id TEXT REFERENCES territories(id),
  territory_snapshot_json TEXT,       -- the territory config used for this search
  status TEXT NOT NULL,               -- pending | succeeded | partial | failed
  provenance TEXT NOT NULL,           -- live | saved | fixture
  is_demo INTEGER NOT NULL DEFAULT 0,
  result_count INTEGER NOT NULL DEFAULT 0,
  searched_summary TEXT,              -- what was searched (shown for empty lists)
  executed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS search_results (
  id TEXT PRIMARY KEY,
  saved_search_id TEXT NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  rank INTEGER NOT NULL,
  match_kind TEXT NOT NULL,           -- company_peer | workflow_comparison | existing_customer | possible_introduction
  match_reason TEXT NOT NULL,         -- plain-language reason to call
  shared_workflow TEXT,               -- the shared operation (e.g. "bagged dry product into shipping cases")
  reference_org_id TEXT REFERENCES organizations(id),
  reference_brief_id TEXT REFERENCES briefs(id),
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  unconfirmed_json TEXT NOT NULL DEFAULT '[]', -- items kept with a question mark (e.g. "manual case packing?")
  next_action TEXT,                   -- contact route summary or next research action
  provenance TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(saved_search_id, facility_id)
);
CREATE INDEX IF NOT EXISTS idx_sr_fac ON search_results(facility_id);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active | archived
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_members (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  position REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | removed
  added_from_search_id TEXT REFERENCES saved_searches(id),
  added_at TEXT NOT NULL,
  UNIQUE(campaign_id, facility_id)
);

-- Call blocks support skip / reorder / resume. Queue membership itself is computed deterministically.
CREATE TABLE IF NOT EXISTS call_blocks (
  id TEXT PRIMARY KEY,
  campaign_id TEXT REFERENCES campaigns(id),  -- NULL = all campaigns
  status TEXT NOT NULL DEFAULT 'active',      -- active | ended
  started_at TEXT NOT NULL,
  ended_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS call_block_items (
  block_id TEXT NOT NULL REFERENCES call_blocks(id) ON DELETE CASCADE,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  manual_position REAL,               -- set when Nick reorders
  state TEXT NOT NULL DEFAULT 'pending', -- pending | skipped | done
  updated_at TEXT NOT NULL,
  PRIMARY KEY (block_id, facility_id)
);

-- Opening the dialer is logged but is NOT a completed call attempt.
CREATE TABLE IF NOT EXISTS dial_events (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  contact_id TEXT,
  route_id TEXT,
  phone_id TEXT,
  method TEXT NOT NULL,               -- tel_link | copy
  created_at TEXT NOT NULL
);

-- One row per saved outcome (= one completed call attempt).
CREATE TABLE IF NOT EXISTS call_activities (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE, -- client-generated; a retried save returns the original row
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  org_id TEXT REFERENCES organizations(id),
  campaign_id TEXT REFERENCES campaigns(id),
  call_block_id TEXT REFERENCES call_blocks(id),
  contact_id TEXT REFERENCES contacts(id),      -- who Nick was trying to reach
  route_id TEXT REFERENCES contact_routes(id),  -- attempted route
  phone_id TEXT REFERENCES phone_numbers(id),
  dialed_number TEXT,
  outcome TEXT NOT NULL,              -- no_answer | voicemail | wrong_number | gatekeeper | live_conversation | referral | callback_agreed | meeting_booked | disqualified
  reached_person INTEGER NOT NULL,
  answered_by TEXT,                   -- who answered, free text ("Receptionist", a name)
  answered_by_contact_id TEXT REFERENCES contacts(id),
  wrong_person INTEGER NOT NULL DEFAULT 0,
  number_disconnected INTEGER NOT NULL DEFAULT 0,
  has_referral INTEGER NOT NULL DEFAULT 0,
  has_follow_up INTEGER NOT NULL DEFAULT 0,
  opened_next_step INTEGER NOT NULL DEFAULT 0, -- referral OR agreed follow-up OR meeting (counted once per call)
  notes TEXT,
  learned TEXT,
  disqualify_reason TEXT,
  dnc_requested INTEGER NOT NULL DEFAULT 0,
  completed_follow_up_id TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_act_fac ON call_activities(facility_id, occurred_at);

CREATE TABLE IF NOT EXISTS referrals (
  id TEXT PRIMARY KEY,
  activity_id TEXT NOT NULL REFERENCES call_activities(id) ON DELETE CASCADE,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  referrer_contact_id TEXT REFERENCES contacts(id),
  referrer_text TEXT,                 -- e.g. "Receptionist" when unnamed
  referred_contact_id TEXT NOT NULL REFERENCES contacts(id),
  ask_for TEXT NOT NULL,              -- whom to ask for (name and/or role)
  reason TEXT,                        -- reason for calling / what the referrer said
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS follow_ups (
  id TEXT PRIMARY KEY,
  activity_id TEXT REFERENCES call_activities(id) ON DELETE CASCADE,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  contact_id TEXT REFERENCES contacts(id),
  referral_id TEXT REFERENCES referrals(id),
  kind TEXT NOT NULL,                 -- callback | email | research | other
  due_at TEXT NOT NULL,               -- absolute UTC instant
  due_timezone TEXT NOT NULL,         -- intended IANA zone (usually the facility's)
  due_local TEXT NOT NULL,            -- "YYYY-MM-DDTHH:mm" in due_timezone, as entered
  window_note TEXT,                   -- e.g. "after 10"
  owner TEXT NOT NULL DEFAULT 'Nick',
  action TEXT NOT NULL,               -- agreed next action
  status TEXT NOT NULL DEFAULT 'open', -- open | done | cancelled
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  completed_activity_id TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fu_due ON follow_ups(status, due_at);

-- Salesforce-ready handoff for a booked meeting. Unknown fields stay NULL/blank.
CREATE TABLE IF NOT EXISTS handoffs (
  id TEXT PRIMARY KEY,
  activity_id TEXT NOT NULL UNIQUE REFERENCES call_activities(id),
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  contact_id TEXT REFERENCES contacts(id),
  fields_json TEXT NOT NULL,          -- HandoffFields (editable)
  status TEXT NOT NULL DEFAULT 'draft', -- draft | reviewed | exported
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- CRM / workbook imports. Raw rows and source identity are preserved.
CREATE TABLE IF NOT EXISTS imports (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  status TEXT NOT NULL,               -- previewed | committed
  summary_json TEXT,
  created_at TEXT NOT NULL,
  committed_at TEXT
);

CREATE TABLE IF NOT EXISTS import_rows (
  id TEXT PRIMARY KEY,
  row_hash TEXT NOT NULL UNIQUE,      -- hash(tab + normalized raw row): re-import keeps one copy
  import_id TEXT NOT NULL REFERENCES imports(id),
  tab TEXT NOT NULL,                  -- customer_sites | salesforce_rows | call_list | contact_evidence | call_notes | csv
  row_number INTEGER NOT NULL,
  raw_json TEXT NOT NULL,
  mapped_json TEXT,
  match_status TEXT NOT NULL DEFAULT 'unmatched', -- matched | ambiguous | unmatched | created
  org_id TEXT REFERENCES organizations(id),
  facility_id TEXT REFERENCES facilities(id),
  candidates_json TEXT,
  created_at TEXT NOT NULL
);

-- Which organizations a Formic reference is relevant to (e.g. Land O'Frost -> True Story / Courage).
CREATE TABLE IF NOT EXISTS formic_reference_targets (
  reference_id TEXT NOT NULL REFERENCES formic_references(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  relevance TEXT,
  PRIMARY KEY (reference_id, org_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL
);
`,
  },
  {
    // When this claim's quote was retrieved (live / fixture research). Sources are keyed by URL and keep their first
    // retrieval date, so a page re-read later needs the date per claim. NULL for saved / imported evidence: the
    // claim keeps its source's original date.
    id: 2,
    name: "evidence_retrieved_at",
    sql: `ALTER TABLE evidence ADD COLUMN retrieved_at TEXT`,
  },
  {
    // Credibility review (docs/audit/IMPLEMENTATION_PLAN.md). Additive only: nothing is dropped or rewritten.
    // The revalidation pass (src/lib/review/revalidate.ts) fills these columns repeatably from stored records,
    // the rules version and rep decisions; it never changes ids, quotes, sources, campaign members, calls,
    // callbacks, notes or rep-entered data.
    id: 3,
    name: "credibility_review",
    sql: `
ALTER TABLE facilities ADD COLUMN review_status TEXT NOT NULL DEFAULT 'eligible';   -- eligible | needs_review | linked
ALTER TABLE facilities ADD COLUMN review_reasons_json TEXT NOT NULL DEFAULT '[]';   -- [{code, text}]
ALTER TABLE facilities ADD COLUMN identity_basis TEXT;                              -- IdentityBasis
ALTER TABLE facilities ADD COLUMN display_name TEXT;                                -- resolved name; NULL = use name (original kept)
ALTER TABLE facilities ADD COLUMN suggested_name TEXT;                              -- shown for review, never auto-applied
ALTER TABLE facilities ADD COLUMN reviewed_at TEXT;
ALTER TABLE facilities ADD COLUMN review_rules_version INTEGER;

CREATE TABLE IF NOT EXISTS facility_links (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  canonical_facility_id TEXT NOT NULL REFERENCES facilities(id),
  relation TEXT NOT NULL,           -- same_site | possible_duplicate | distinct
  origin TEXT NOT NULL,             -- auto | rep
  signals_json TEXT NOT NULL DEFAULT '{}',
  rules_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (facility_id, canonical_facility_id)
);
CREATE INDEX IF NOT EXISTS idx_facility_links_canonical ON facility_links(canonical_facility_id);

ALTER TABLE evidence ADD COLUMN acceptance TEXT;          -- accepted | weak | rejected (NULL = not yet validated)
ALTER TABLE evidence ADD COLUMN acceptance_reason TEXT;
ALTER TABLE evidence ADD COLUMN scope_override TEXT;      -- 'company' when a site-tagged row is company boilerplate

ALTER TABLE search_results ADD COLUMN review_status TEXT NOT NULL DEFAULT 'eligible'; -- eligible | needs_review | linked | unsupported
ALTER TABLE search_results ADD COLUMN review_reasons_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE search_results ADD COLUMN original_json TEXT; -- first-seen {match_kind, match_reason, shared_workflow, next_action}
ALTER TABLE saved_searches ADD COLUMN eligible_count INTEGER;
ALTER TABLE saved_searches ADD COLUMN review_count INTEGER;
ALTER TABLE saved_searches ADD COLUMN removed_count INTEGER;
ALTER TABLE saved_searches ADD COLUMN callable_count INTEGER;

ALTER TABLE contacts ADD COLUMN name_status TEXT;         -- ok | first_name_only | role_only | needs_review | rejected
ALTER TABLE contacts ADD COLUMN name_review_reason TEXT;
ALTER TABLE contacts ADD COLUMN suggested_name TEXT;

ALTER TABLE contact_routes ADD COLUMN route_type_original TEXT;  -- set once, when the pass first changes route_type
ALTER TABLE contact_routes ADD COLUMN route_type_reason TEXT;

-- Rep decisions always win over rules. Search-result decisions are keyed '<saved_search_id>|<facility_id>' because
-- result ids change when a run is retried.
CREATE TABLE IF NOT EXISTS review_decisions (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,   -- facility | search_result | evidence | contact | route | facility_link
  subject_key TEXT NOT NULL,
  decision TEXT NOT NULL,       -- confirm | reject | rename | link | unlink | retype
  value_json TEXT,
  note TEXT,
  decided_at TEXT NOT NULL,
  UNIQUE (subject_type, subject_key, decision)
);
`,
  },
  {
    // Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md decision 3): idempotent create-with-members. Additive only:
    // one nullable column and a partial unique index; no existing row changes.
    id: 4,
    name: "campaign_create_key",
    sql: `
ALTER TABLE campaigns ADD COLUMN create_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_campaigns_create_key ON campaigns(create_key) WHERE create_key IS NOT NULL;
`,
  },
];
