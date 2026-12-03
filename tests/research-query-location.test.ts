/**
 * The plant a rep means (src/lib/research/queryLocation.ts): parsing the "Plant city or address" field, splitting a
 * location typed into the company name field off the name, the hints and run label POST /api/research builds, and
 * the street comparison site selection uses. Pure functions: no database, no network.
 */
import { describe, expect, it } from "vitest";
import {
  findStreetMentions,
  formatLocation,
  locationHints,
  parseLocation,
  researchRequestInput,
  sameStreet,
  splitCompanyQuery,
} from "@/lib/research/queryLocation";

describe("parseLocation", () => {
  it("reads a city and state with or without a comma, a state name and a ZIP", () => {
    expect(parseLocation("Bartlett, IL")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("Bartlett IL")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("Bartlett, Illinois 60103")).toEqual({ city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("Elk Grove Village, IL 60007")).toEqual({ city: "Elk Grove Village", state: "IL", zip: "60007" });
    expect(parseLocation("Charleston, West Virginia")).toEqual({ city: "Charleston", state: "WV" });
    expect(parseLocation("Kansas City, Kansas")).toEqual({ city: "Kansas City", state: "KS" });
  });

  it("reads a full street address, with commas or without", () => {
    expect(parseLocation("1350 Munger Rd, Bartlett, IL 60103")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("1350 Munger Road Bartlett IL 60103")).toEqual({ street: "1350 Munger Road", city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("1350 Munger Rd, Bartlett, IL")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL" });
    // A street the extractor's suffix list does not know still reads when commas separate it from the city.
    expect(parseLocation("1350 Munger, Bartlett, IL")).toEqual({ street: "1350 Munger", city: "Bartlett", state: "IL" });
  });

  it("accepts lower-case typing, a trailing country and a facility word", () => {
    expect(parseLocation("1350 munger rd, bartlett, il 60103")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("bartlett il")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("Bartlett, IL, USA")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("Bartlett, IL plant")).toEqual({ city: "Bartlett", state: "IL" });
  });

  it("allows a lone city, state, ZIP or street line", () => {
    expect(parseLocation("Bartlett")).toEqual({ city: "Bartlett" });
    expect(parseLocation("elk grove village")).toEqual({ city: "Elk Grove Village" });
    expect(parseLocation("Illinois")).toEqual({ state: "IL" });
    expect(parseLocation("60103")).toEqual({ zip: "60103" });
    expect(parseLocation("1350 Munger Rd")).toEqual({ street: "1350 Munger Rd" });
  });

  it("returns null for text that is no location", () => {
    for (const bad of ["", "   ", "near the airport by the highway exit ramp", "54 Place", "Suite 5, 1350", "Acme, Reno, NV", "x".repeat(201)]) {
      expect(parseLocation(bad), bad).toBeNull();
    }
  });

  it("reads a comma without a space after it, and keeps the place when the street has no house number", () => {
    expect(parseLocation("Bartlett,IL")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("1350 Munger Rd,Bartlett,IL 60103")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("Munger Rd, Bartlett, IL")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("Munger Road Bartlett IL 60103")).toEqual({ city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("1350 Munger Rd, Bartlett")).toEqual({ street: "1350 Munger Rd", city: "Bartlett" });
    expect(parseLocation("Munger Rd, Bartlett")).toEqual({ city: "Bartlett" });
  });

  it("never reads a street name, or a place that is no city, as the city", () => {
    for (const bad of ["Munger Road", "Munger Rd", "Munger Road, IL", "Chicago suburbs", "the Chicago suburbs", "Chicago area", "greater Chicago", "Cook County, IL", "Chicago suburbs, IL"]) {
      expect(parseLocation(bad), bad).toBeNull();
    }
    // Cities that end in a street word still read.
    expect(parseLocation("Federal Way, WA")).toEqual({ city: "Federal Way", state: "WA" });
    expect(parseLocation("Newtown Square, PA")).toEqual({ city: "Newtown Square", state: "PA" });
    expect(parseLocation("Port St. Lucie, FL")).toEqual({ city: "Port St. Lucie", state: "FL" });
  });

  it("never reads a regional qualifier as the city: the state alone, or null without a state", () => {
    expect(parseLocation("Northwest, IL")).toEqual({ state: "IL" });
    expect(parseLocation("Central Illinois")).toEqual({ state: "IL" });
    expect(parseLocation("Upstate NY")).toEqual({ state: "NY" });
    expect(parseLocation("Southern California")).toEqual({ state: "CA" });
    expect(parseLocation("North Central Illinois")).toEqual({ state: "IL" });
    expect(parseLocation("north-central illinois")).toEqual({ state: "IL" });
    expect(parseLocation("Downstate Illinois 62701")).toEqual({ state: "IL", zip: "62701" });
    expect(parseLocation("NW Indiana")).toEqual({ state: "IN" });
    expect(parseLocation("in the Northwest, IL")).toEqual({ state: "IL" });
    for (const bad of ["Northwest", "Midwest", "the Midwest", "Central", "Southeast", "upstate"]) {
      expect(parseLocation(bad), bad).toBeNull();
    }
    // A city named with a direction is still a city.
    expect(parseLocation("North Chicago, IL")).toEqual({ city: "North Chicago", state: "IL" });
    expect(parseLocation("West Chicago, IL")).toEqual({ city: "West Chicago", state: "IL" });
    expect(parseLocation("East Moline, IL")).toEqual({ city: "East Moline", state: "IL" });
    expect(parseLocation("South Bend, IN")).toEqual({ city: "South Bend", state: "IN" });
    expect(parseLocation("West Chicago")).toEqual({ city: "West Chicago" });
    // The route: a state-only hint (a site in the state matches), or 400 with help when there is no state.
    expect(researchRequestInput("Creative Werks", "Central Illinois")).toEqual({
      input: { query: "Creative Werks", hints: { locationSource: "rep", expectedState: "IL", extraQueries: ["Creative Werks IL"] } },
      label: "Research: Creative Werks — IL",
      location: { state: "IL" },
    });
    expect(researchRequestInput("Creative Werks", "Midwest")).toBeNull();
  });

  it("drops a leading in / near / at / our / the and a trailing facility word", () => {
    expect(parseLocation("the Bartlett plant")).toEqual({ city: "Bartlett" });
    expect(parseLocation("our Bartlett facility")).toEqual({ city: "Bartlett" });
    expect(parseLocation("in the Bartlett, IL plant")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("near Bartlett, IL")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("in Bartlett")).toEqual({ city: "Bartlett" });
    expect(parseLocation("at 1350 Munger Rd, Bartlett, IL")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL" });
    // "The" that is part of the city's name stays.
    expect(parseLocation("The Woodlands, TX")).toEqual({ city: "The Woodlands", state: "TX" });
  });

  it("reads AP state abbreviations", () => {
    expect(parseLocation("Bartlett, Ill.")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("Bartlett Ill")).toEqual({ city: "Bartlett", state: "IL" });
    expect(parseLocation("1350 Munger Rd., Bartlett, Ill. 60103")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL", zip: "60103" });
    expect(parseLocation("1350 Munger Rd Bartlett Ill.")).toEqual({ street: "1350 Munger Rd", city: "Bartlett", state: "IL" });
    const ap: [string, string][] = [
      ["Sacramento, Calif.", "CA"],
      ["Madison, Wis.", "WI"],
      ["Detroit, Mich.", "MI"],
      ["Duluth, Minn.", "MN"],
      ["Fort Wayne, Ind.", "IN"],
      ["Austin, Tex.", "TX"],
      ["Tampa, Fla.", "FL"],
      ["Atlanta, Ga.", "GA"],
      ["Newark, N.J.", "NJ"],
      ["Buffalo, N.Y.", "NY"],
      ["Charlotte, N.C.", "NC"],
      ["Greenville, S.C.", "SC"],
      ["Erie, Pa.", "PA"],
      ["Boston, Mass.", "MA"],
      ["Tacoma, Wash.", "WA"],
      ["Salem, Ore.", "OR"],
      ["Tucson, Ariz.", "AZ"],
      ["Boulder, Colo.", "CO"],
      ["Reno, Nev.", "NV"],
      ["Memphis, Tenn.", "TN"],
      ["Louisville, Ky.", "KY"],
      ["Joplin, Mo.", "MO"],
      ["Mobile, Ala.", "AL"],
      ["Little Rock, Ark.", "AR"],
      ["Tulsa, Okla.", "OK"],
      ["Wichita, Kan.", "KS"],
      ["Omaha, Neb.", "NE"],
      ["Ames, Iowa", "IA"],
      ["Hartford, Conn.", "CT"],
      ["Baltimore, Md.", "MD"],
      ["Richmond, Va.", "VA"],
      ["Charleston, W. Va.", "WV"],
      ["Dayton, Ohio", "OH"],
    ];
    for (const [text, state] of ap) expect(parseLocation(text), text).toEqual({ city: text.split(",")[0], state });
  });

  it("formats what it read", () => {
    expect(formatLocation({ street: "1350 Munger Rd", city: "Bartlett", state: "IL", zip: "60103" })).toBe("1350 Munger Rd, Bartlett, IL 60103");
    expect(formatLocation({ city: "Bartlett", state: "IL" })).toBe("Bartlett, IL");
    expect(formatLocation({ city: "Bartlett" })).toBe("Bartlett");
  });
});

describe("splitCompanyQuery", () => {
  it("splits a street address typed after the company name", () => {
    expect(splitCompanyQuery("Creative Werks 1350 Munger Rd Bartlett IL 60103")).toEqual({ company: "Creative Werks", location: "1350 Munger Rd Bartlett IL 60103" });
    expect(splitCompanyQuery("Creative Werks, 1350 Munger Rd, Bartlett, IL 60103")).toEqual({ company: "Creative Werks", location: "1350 Munger Rd, Bartlett, IL 60103" });
    expect(splitCompanyQuery("Creative Werks at 1350 Munger Road, Bartlett, IL")).toEqual({ company: "Creative Werks", location: "1350 Munger Road, Bartlett, IL" });
    expect(splitCompanyQuery("Creative Werks 1350 Munger Rd")).toEqual({ company: "Creative Werks", location: "1350 Munger Rd" });
    // The rightmost house number starts the address: the digits in the name stay in the name.
    expect(splitCompanyQuery("Route 66 Foods 100 Main St, Reno, NV 89502")).toEqual({ company: "Route 66 Foods", location: "100 Main St, Reno, NV 89502" });
    expect(splitCompanyQuery("7-Eleven 100 Main St, Reno, NV")).toEqual({ company: "7-Eleven", location: "100 Main St, Reno, NV" });
    expect(splitCompanyQuery("Acme 100 Main St Suite 200, Reno, NV")).toEqual({ company: "Acme", location: "100 Main St Suite 200, Reno, NV" });
  });

  it("splits a trailing City, ST [ZIP] after a comma or a spaced dash", () => {
    expect(splitCompanyQuery("Creative Werks, Bartlett, IL")).toEqual({ company: "Creative Werks", location: "Bartlett, IL" });
    expect(splitCompanyQuery("Creative Werks, Bartlett IL 60103")).toEqual({ company: "Creative Werks", location: "Bartlett IL 60103" });
    expect(splitCompanyQuery("Acme Foods, Inc., Reno, NV")).toEqual({ company: "Acme Foods, Inc.", location: "Reno, NV" });
    expect(splitCompanyQuery("Creative Werks — Bartlett, IL")).toEqual({ company: "Creative Werks", location: "Bartlett, IL" });
    expect(splitCompanyQuery("creative werks, bartlett, il")).toEqual({ company: "creative werks", location: "bartlett, il" });
  });

  it("reads commas with or without spaces around them, as the location field does", () => {
    expect(splitCompanyQuery("Creative Werks,Bartlett,IL")).toEqual({ company: "Creative Werks", location: "Bartlett, IL" });
    expect(splitCompanyQuery("Creative Werks , Bartlett ,IL 60103")).toEqual({ company: "Creative Werks", location: "Bartlett, IL 60103" });
    expect(splitCompanyQuery("Creative Werks,1350 Munger Rd,Bartlett,IL")).toEqual({ company: "Creative Werks", location: "1350 Munger Rd, Bartlett, IL" });
    expect(researchRequestInput("Creative Werks,Bartlett,IL")!.input).toEqual({
      query: "Creative Werks",
      hints: { locationSource: "rep", expectedCity: "Bartlett", expectedState: "IL", extraQueries: ["Creative Werks Bartlett IL"] },
    });
    // A URL is never rewritten.
    expect(splitCompanyQuery("https://example.com/plants?ids=1,2")).toEqual({ company: "https://example.com/plants?ids=1,2", location: null });
  });

  it("a house number with street words just before the separator is unsure: nothing is split", () => {
    for (const q of [
      "Creative Werks 1350 Munger, Bartlett, IL",
      "Creative Werks 1350 Munger — Bartlett, IL",
      "Creative Werks 1350, Bartlett, IL",
      "Creative Werks 1350 W. Munger, Bartlett, IL 60103",
    ]) {
      expect(splitCompanyQuery(q), q).toEqual({ company: q, location: null });
    }
    // A number of one or two digits in a name still leaves the place to split.
    expect(splitCompanyQuery("Route 66 Foods, Reno, NV")).toEqual({ company: "Route 66 Foods", location: "Reno, NV" });
    expect(splitCompanyQuery("Pier 39 Seafood, San Francisco, CA")).toEqual({ company: "Pier 39 Seafood", location: "San Francisco, CA" });
    // An address that is certainly a street (a suffix after a street name) still splits off whole.
    expect(splitCompanyQuery("Creative Werks 1350 Munger Rd, Bartlett, IL")).toEqual({ company: "Creative Werks", location: "1350 Munger Rd, Bartlett, IL" });
    expect(splitCompanyQuery("Acme 1350 Northwest Hwy, Palatine, IL")).toEqual({ company: "Acme", location: "1350 Northwest Hwy, Palatine, IL" });
  });

  it("never splits domains, names with digits, or when no company name would be left", () => {
    for (const q of [
      "3M",
      "7-Eleven",
      "Route 66 Foods",
      "21st Century Snacks",
      "creative-werks.com",
      "https://www.creative-werks.com/visit-us",
      "www.acme-il.com",
      "Studio 54 Place",
      "Mary's Gone Crackers, Inc.",
      "Acme, IN",
      "1350 Munger Rd, Bartlett, IL",
    ]) {
      expect(splitCompanyQuery(q), q).toEqual({ company: q, location: null });
    }
  });

  it("does not split when unsure: no state, no comma before the city, or a two-letter word that is not typed as a state", () => {
    for (const q of ["Creative Werks Bartlett", "Creative Werks Bartlett IL", "Peet's Coffee, Emeryville", "Johnson, Smith, Co", "Johnson, Smith, Co.", "Acme 100 Main", "Pet Supplies, Little Miss"]) {
      expect(splitCompanyQuery(q), q).toEqual({ company: q, location: null });
    }
  });

  it("a number inside the name never starts the address: only a street with a suffix after a street name does", () => {
    expect(splitCompanyQuery("Route 66 Foods, Reno, NV")).toEqual({ company: "Route 66 Foods", location: "Reno, NV" });
    expect(splitCompanyQuery("Pier 39 Seafood, San Francisco, CA")).toEqual({ company: "Pier 39 Seafood", location: "San Francisco, CA" });
    expect(splitCompanyQuery("Studio 54 Bakery, Reno, NV 89502")).toEqual({ company: "Studio 54 Bakery", location: "Reno, NV 89502" });
    expect(splitCompanyQuery("Studio 54 Place, Reno, NV")).toEqual({ company: "Studio 54 Place", location: "Reno, NV" });
    expect(splitCompanyQuery("Pier 39 Seafood, 100 Main St, San Francisco, CA")).toEqual({ company: "Pier 39 Seafood", location: "100 Main St, San Francisco, CA" });
    // A whole address typed after its own comma is split there, with or without a suffix.
    expect(splitCompanyQuery("Creative Werks, 1350 Munger, Bartlett, IL")).toEqual({ company: "Creative Werks", location: "1350 Munger, Bartlett, IL" });
  });

  it("splits AP state abbreviations typed with their period or after a comma", () => {
    expect(splitCompanyQuery("Creative Werks, Bartlett, Ill.")).toEqual({ company: "Creative Werks", location: "Bartlett, Ill." });
    expect(splitCompanyQuery("Acme Foods, Atlanta, Ga.")).toEqual({ company: "Acme Foods", location: "Atlanta, Ga." });
    expect(researchRequestInput("Creative Werks, Bartlett, Ill.")!.input.hints).toMatchObject({ expectedCity: "Bartlett", expectedState: "IL" });
  });

  it("splits '<name> in <City>, ST', never a name that goes on after 'in'", () => {
    expect(splitCompanyQuery("Creative Werks in Bartlett, IL")).toEqual({ company: "Creative Werks", location: "Bartlett, IL" });
    expect(splitCompanyQuery("Creative Werks in Elk Grove Village, IL 60007")).toEqual({ company: "Creative Werks", location: "Elk Grove Village, IL 60007" });
    expect(splitCompanyQuery("Made in America Foods in Reno, NV")).toEqual({ company: "Made in America Foods", location: "Reno, NV" });
    for (const q of ["Made in America Foods", "Made in Kansas City, Kansas", "Grown in Idaho Farms", "Lost in Space Snacks, NV", "Born in Brooklyn, NY", "Creative Werks in Bartlett"]) {
      expect(splitCompanyQuery(q), q).toEqual({ company: q, location: null });
    }
  });
});

describe("researchRequestInput (POST /api/research)", () => {
  it("keeps the single-field flow unchanged when no location is given", () => {
    expect(researchRequestInput("Creative Werks", "")).toEqual({ input: { query: "Creative Werks" }, label: "Research: Creative Werks", location: null });
    expect(researchRequestInput("Creative Werks", null)?.input).toEqual({ query: "Creative Werks" });
  });

  it("turns the location field into the rep's hints and a label naming both", () => {
    const t = researchRequestInput("Creative Werks", "Bartlett, IL")!;
    expect(t.label).toBe("Research: Creative Werks — Bartlett, IL");
    expect(t.input).toEqual({
      query: "Creative Werks",
      hints: { locationSource: "rep", expectedCity: "Bartlett", expectedState: "IL", extraQueries: ["Creative Werks Bartlett IL"] },
    });
  });

  it("carries the street (and a street-qualified search) when the rep gave one", () => {
    const t = researchRequestInput("Creative Werks", "1350 Munger Rd, Bartlett, IL 60103")!;
    expect(t.label).toBe("Research: Creative Werks — 1350 Munger Rd, Bartlett, IL 60103");
    expect(t.input.hints).toEqual({
      locationSource: "rep",
      expectedCity: "Bartlett",
      expectedState: "IL",
      expectedStreet: "1350 Munger Rd",
      expectedZip: "60103",
      extraQueries: ["Creative Werks Bartlett IL", "Creative Werks 1350 Munger Rd Bartlett"],
    });
  });

  it("splits an address typed into the name field; the location field wins over it; the query is the company only", () => {
    const split = researchRequestInput("Creative Werks 1350 Munger Rd Bartlett IL 60103")!;
    expect(split.input.query).toBe("Creative Werks");
    expect(split.input.hints?.expectedStreet).toBe("1350 Munger Rd");
    expect(split.label).toBe("Research: Creative Werks — 1350 Munger Rd, Bartlett, IL 60103");

    const both = researchRequestInput("Creative Werks, Elk Grove Village, IL", "Bartlett, IL")!;
    expect(both.input.query).toBe("Creative Werks");
    expect(both.input.hints?.expectedCity).toBe("Bartlett");
  });

  it("is null when the location field cannot be read (the route answers 400)", () => {
    expect(researchRequestInput("Creative Werks", "near the airport by the highway exit ramp")).toBeNull();
  });

  it("locationHints quotes nothing and keeps a ZIP-only location searchable", () => {
    expect(locationHints('Acme "Foods"', { zip: "60103" })).toEqual({ locationSource: "rep", expectedZip: "60103", extraQueries: ["Acme Foods 60103"] });
  });
});

describe("sameStreet and findStreetMentions", () => {
  it("compares house number, street name and suffix; units and directions do not matter", () => {
    expect(sameStreet("1350 Munger Rd", "1350 Munger Road")).toBe(true);
    expect(sameStreet("1350 W. Munger Road, Suite 5", "1350 Munger Rd")).toBe(true);
    expect(sameStreet("1350 Munger", "1350 Munger Rd")).toBe(true);
    expect(sameStreet("1460-1470 Brummel Ave", "1470 Brummel Avenue")).toBe(true);
    expect(sameStreet("1350 Munger Lane", "1350 Munger Rd")).toBe(false);
    expect(sameStreet("1351 Munger Rd", "1350 Munger Rd")).toBe(false);
    expect(sameStreet("901 Wellington Avenue", "1460 Brummel Avenue")).toBe(false);
    expect(sameStreet(null, "1350 Munger Rd")).toBe(false);
  });

  it("compares every street-name word, and conflicting directions are different streets", () => {
    expect(sameStreet("1350 Munger Industrial Rd", "1350 Munger Rd")).toBe(false);
    expect(sameStreet("100 North Ave", "100 South Ave")).toBe(false);
    expect(sameStreet("100 North Ave", "100 North Avenue")).toBe(true);
    expect(sameStreet("100 N Main St", "100 S Main St")).toBe(false);
    expect(sameStreet("100 N. Main St", "100 North Main Street")).toBe(true);
    expect(sameStreet("100 N Main St", "100 Main Street")).toBe(true);
    expect(sameStreet("100 Main St NW", "100 Main St SW")).toBe(false);
    expect(sameStreet("100 St. Charles Rd", "100 Saint Charles Road")).toBe(true);
    const text = "The company moved to 100 North Avenue in Reno last year.";
    expect(findStreetMentions(text, "100 North Ave").map((m) => m.line)).toEqual(["100 North Avenue"]);
    expect(findStreetMentions(text, "100 South Ave")).toEqual([]);
  });

  it("reads the spelled-out intercardinal directions like their abbreviations", () => {
    expect(sameStreet("100 Northwest Hwy", "100 NW Hwy")).toBe(true);
    expect(sameStreet("100 Northwest Highway", "100 NW. Hwy")).toBe(true);
    expect(sameStreet("1350 Northwest Munger Rd", "1350 NW Munger Road")).toBe(true);
    expect(sameStreet("100 Main St Southeast", "100 Main St SE")).toBe(true);
    expect(sameStreet("100 Northeast Blvd", "100 NE Blvd")).toBe(true);
    expect(sameStreet("100 Southwest Pkwy", "100 SW Parkway")).toBe(true);
    expect(sameStreet("100 Northwest Hwy", "100 Northeast Hwy")).toBe(false);
    expect(sameStreet("100 Main St Southeast", "100 Main St SW")).toBe(false);
    expect(sameStreet("1350 Northwest Munger Rd", "1350 SW Munger Rd")).toBe(false);
    const text = "The plant at 1350 Northwest Munger Road in Bartlett opened in 2019.";
    expect(findStreetMentions(text, "1350 Munger Rd").map((m) => m.line)).toEqual(["1350 Northwest Munger Road"]);
    // A spelled-out intercardinal still names a street on its own (the rep may type only the street line).
    expect(parseLocation("1350 Northwest Hwy")).toEqual({ street: "1350 Northwest Hwy" });
  });

  it("finds the street where the page prints it in running text", () => {
    const text = "Creative Werks leased the building at 1350 Munger Road in Bartlett for candy packaging.";
    const [m] = findStreetMentions(text, "1350 Munger Rd");
    expect(m.line).toBe("1350 Munger Road");
    expect(text.slice(m.index, m.end)).toBe("1350 Munger Road");
    expect(findStreetMentions(text, "1350 Munger Lane")).toEqual([]);
    expect(findStreetMentions("Suite 1350 Mungerford Plaza", "1350 Munger Rd")).toEqual([]);
  });
});
