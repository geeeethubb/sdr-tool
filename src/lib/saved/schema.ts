/**
 * Saved public research corpus (src/lib/saved/corpus.json). Used when live research is unavailable:
 * README leads plus facts quoted verbatim from the README's cited pages, each with its source and
 * retrieval date. Loaded into the database at bootstrap with provenance "saved"; East Bay records are
 * flagged is_demo and kept separate from live results.
 */
import type { EvidenceStatus, FacilityType, FormicReferenceKind, PhoneKind, RoleCategory, RouteType, TagKind } from "../types";

export interface SavedSource {
  key: string;
  url: string;
  title: string;
  publishedAt?: string | null; // date shown on the page, if any
  retrievedAt: string; // YYYY-MM-DD the saved research was captured
  note?: string; // e.g. "Cited in README"; "PDF board packet"
}

export interface SavedOrg {
  key: string;
  name: string;
  domain?: string;
  website?: string;
  aliases?: string[];
  kind?: "company" | "brand" | "operator" | "parent";
}

export interface SavedFact {
  field: string; // address | operator | product | work_step | capability | relationship | facility_type | territory | other
  claim: string; // plain-language claim
  value?: string;
  status: EvidenceStatus; // published when quoted from a source; hypothesis for README leads not yet verified
  sourceKey: string;
  quote?: string; // verbatim text from the source
}

export interface SavedFacility {
  key: string;
  name: string;
  group: "named_company" | "east_bay_record";
  isDemo: boolean;
  operator?: string; // org key
  brand?: string; // org key
  parent?: string; // org key
  addressLine?: string;
  city: string;
  state: string;
  zip?: string;
  website?: string;
  facilityType: FacilityType;
  facilityTypeStatus: EvidenceStatus;
  question?: string; // first question to test (README)
  tags: { kind: TagKind; value: string; status: EvidenceStatus; sourceKey?: string; quote?: string }[];
  facts: SavedFact[];
  contacts: {
    fullName?: string; // only when printed in a source
    title?: string;
    targetRole?: string;
    roleCategory: RoleCategory;
    status: EvidenceStatus;
    sourceKey: string;
    quote?: string;
  }[];
  phones: {
    number: string; // exactly as published
    kind: PhoneKind;
    routeType: RouteType;
    label: string;
    contactIndex?: number; // index into contacts when the number belongs to a person
    sourceKey: string;
    quote?: string;
  }[];
  emails?: { email: string; label: string; contactIndex?: number; sourceKey: string; quote?: string }[];
  strongestEvidence?: string; // claim text
  keyUnknown?: string;
}

export interface SavedRelationship {
  from: string; // org key
  to: string; // org key
  relation: string; // brand_of | operated_by | subsidiary_of | parent_of | fulfilled_by | related
  claim: string;
  status: EvidenceStatus;
  sourceKey: string;
  quote?: string;
}

export interface SavedFormicReference {
  key: string;
  kind: FormicReferenceKind;
  title: string;
  url?: string;
  task?: string;
  limits?: string;
  basis: "documented" | "rep_confirmed" | "public_story" | "crm_import" | "to_investigate";
  internalOnly: boolean;
  orgKey?: string;
  sourceKey?: string;
  /** Org keys of reference companies this is relevant to (e.g. Land O'Frost -> True Story). */
  appliesTo: string[];
  relevance?: string;
}

export interface SavedCorpus {
  label: string;
  retrievedAt: string;
  sources: SavedSource[];
  organizations: SavedOrg[];
  relationships: SavedRelationship[];
  facilities: SavedFacility[];
  formicReferences: SavedFormicReference[];
}
