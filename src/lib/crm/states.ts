/** US state names, abbreviations and primary IANA time zones (used for imported sites and Apollo locations). */

export const US_STATES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  PR: "Puerto Rico",
};

const BY_NAME = new Map(Object.entries(US_STATES).map(([abbr, name]) => [name.toLowerCase(), abbr]));

/** "California" / "ca" / "Calif." -> "CA"; unknown values -> null. */
export function stateAbbr(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim().replace(/\.$/, "");
  if (!s) return null;
  const up = s.toUpperCase();
  if (US_STATES[up]) return up;
  const byName = BY_NAME.get(s.toLowerCase());
  if (byName) return byName;
  if (/^calif$/i.test(s)) return "CA";
  return null;
}

/** "CA" -> "California" (Apollo location strings use full state names). */
export function stateName(input: string | null | undefined): string | null {
  const abbr = stateAbbr(input);
  return abbr ? US_STATES[abbr] : null;
}

const PACIFIC = ["CA", "WA", "OR", "NV"];
const MOUNTAIN = ["CO", "MT", "NM", "UT", "WY", "ID"];
const CENTRAL = ["AL", "AR", "IL", "IA", "KS", "LA", "MN", "MS", "MO", "NE", "ND", "OK", "SD", "TN", "TX", "WI"];

/** Primary IANA zone for a state; defaults to Pacific (the pilot territory) when unknown. */
export function stateTimeZone(input: string | null | undefined): string {
  const abbr = stateAbbr(input);
  if (!abbr) return "America/Los_Angeles";
  if (PACIFIC.includes(abbr)) return "America/Los_Angeles";
  if (abbr === "AZ") return "America/Phoenix";
  if (MOUNTAIN.includes(abbr)) return "America/Denver";
  if (CENTRAL.includes(abbr)) return "America/Chicago";
  if (abbr === "AK") return "America/Anchorage";
  if (abbr === "HI") return "Pacific/Honolulu";
  if (abbr === "PR") return "America/Puerto_Rico";
  return "America/New_York";
}
