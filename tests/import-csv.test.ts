import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { decodeCsvBuffer, detectDelimiter, parseCsv } from "@/lib/crm/csv";
import { mapHeaders, previewMapping, recognizeTab, recognizeTabName } from "@/lib/crm/mapping";
import { classifyPhone, classifyRole, isCustomerRow, isProspectRow, mapOutcome, parseImportDate, splitAddress } from "@/lib/crm/parse";
import { buildSheet, detectFormat, readCsvSheet } from "@/lib/crm/sheets";
import { canonicalRowJson, importRowHash } from "@/lib/crm/import";
import { stateTimeZone } from "@/lib/crm/states";

describe("RFC 4180 CSV parser", () => {
  it("parses plain records with LF, CRLF and CR line endings", () => {
    expect(parseCsv("a,b,c\n1,2,3\n")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\r1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("handles quoted fields with delimiters, escaped quotes and embedded line breaks", () => {
    const text = 'name,notes\r\n"Harbor Snacks, Inc.","Said ""call Thursday""\r\nafter 10"\r\nPlain,"x"\r\n';
    expect(parseCsv(text)).toEqual([
      ["name", "notes"],
      ["Harbor Snacks, Inc.", 'Said "call Thursday"\r\nafter 10'],
      ["Plain", "x"],
    ]);
  });

  it("keeps empty fields, including a trailing empty quoted field", () => {
    expect(parseCsv('a,,c\n,,\n"",""')).toEqual([
      ["a", "", "c"],
      ["", "", ""],
      ["", ""],
    ]);
    expect(parseCsv("a,")).toEqual([["a", ""]]);
    expect(parseCsv("")).toEqual([]);
  });

  it("strips a UTF-8 byte-order mark", () => {
    expect(parseCsv("﻿Account,City\nA,Oakland")).toEqual([
      ["Account", "City"],
      ["A", "Oakland"],
    ]);
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("Account,City\r\nA,Oakland\r\n")]);
    const text = decodeCsvBuffer(bytes);
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(parseCsv(text)[0]).toEqual(["Account", "City"]);
  });

  it("decodes UTF-16 LE exports and falls back to Windows-1252", () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Account\tCity\nCafé\tOakland\n", "utf16le")]);
    const t = decodeCsvBuffer(new Uint8Array(utf16));
    expect(parseCsv(t)).toEqual([
      ["Account", "City"],
      ["Café", "Oakland"],
    ]);
    const latin = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x78]); // "Café,x" in Windows-1252
    expect(decodeCsvBuffer(latin)).toBe("Café,x");
  });

  it("detects semicolon and tab delimiters outside quotes", () => {
    expect(detectDelimiter('"a,b";c;d\n1;2;3')).toBe(";");
    expect(detectDelimiter("a\tb\tc\n")).toBe("\t");
    expect(detectDelimiter("a,b;c,d")).toBe(",");
    expect(parseCsv("a;b\n1;2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("is lenient with stray and unterminated quotes", () => {
    expect(parseCsv('a,5" pipe,c')).toEqual([["a", '5" pipe', "c"]]);
    expect(parseCsv('"abc"def,g')).toEqual([["abcdef", "g"]]);
    expect(parseCsv('a,"unterminated\nstill going')).toEqual([["a", "unterminated\nstill going"]]);
  });

  it("builds a sheet: first non-empty row is the header, blank rows skipped, duplicate headers suffixed", () => {
    const sheet = buildSheet("Call list", [
      { rowNumber: 1, cells: ["", ""] },
      { rowNumber: 2, cells: ["Phone", "Phone", ""] },
      { rowNumber: 3, cells: ["510-555-0101", "510-555-0102"] },
      { rowNumber: 4, cells: ["", ""] },
      { rowNumber: 5, cells: ["510-555-0103", ""] },
    ])!;
    expect(sheet.headers).toEqual(["Phone", "Phone (2)"]);
    expect(sheet.rows.map((r) => r.rowNumber)).toEqual([3, 5]);
    expect(sheet.rows[1].values).toEqual(["510-555-0103", ""]);
  });

  it("reads the fictional call-list fixture with record numbers as row numbers", () => {
    const data = fs.readFileSync(path.join(__dirname, "fixtures", "import", "call_list.csv"));
    const sheet = readCsvSheet(new Uint8Array(data), "Call list")!;
    expect(sheet.headers.slice(0, 3)).toEqual(["Company", "Site", "Address"]);
    expect(sheet.rows.length).toBe(3);
    expect(sheet.rows[0].rowNumber).toBe(2);
    expect(sheet.rows[1].values[sheet.headers.indexOf("Notes")]).toContain("\n");
  });

  it("detects the upload format", () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    expect(detectFormat("Formic_SDR_Account_Map.xlsx", zip)).toBe("xlsx");
    expect(detectFormat("export.csv", new TextEncoder().encode("a,b"))).toBe("csv");
    expect(() => detectFormat("old.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]))).toThrow(/xlsx/);
    expect(() => detectFormat("fake.xlsx", new TextEncoder().encode("a,b"))).toThrow();
  });
});

describe("tab recognition", () => {
  it("recognizes the five workbook tabs case-insensitively and fuzzily", () => {
    expect(recognizeTabName("Customer sites")).toBe("customer_sites");
    expect(recognizeTabName("CUSTOMER SITES")).toBe("customer_sites");
    expect(recognizeTabName("customer_sites")).toBe("customer_sites");
    expect(recognizeTabName("Salesforce rows")).toBe("salesforce_rows");
    expect(recognizeTabName("Salesforce Rows (Nov 11)")).toBe("salesforce_rows");
    expect(recognizeTabName("Call list")).toBe("call_list");
    expect(recognizeTabName("call-list")).toBe("call_list");
    expect(recognizeTabName("Contact evidence")).toBe("contact_evidence");
    expect(recognizeTabName("Call notes")).toBe("call_notes");
    expect(recognizeTabName("Call Log")).toBe("call_notes");
    expect(recognizeTabName("Formic_SDR_Account_Map - Call list.csv")).toBe("call_list");
    expect(recognizeTabName("Formic_SDR_Account_Map - Call notes.csv")).toBe("call_notes");
    expect(recognizeTabName("Sheet1")).toBeNull();
  });

  it("falls back to headers but never infers the customer tab", () => {
    expect(recognizeTab("Sheet1", ["Account", "Date", "Outcome", "Notes"])).toBe("call_notes");
    expect(recognizeTab("Sheet2", ["Account Name", "Account Owner", "Type"])).toBe("salesforce_rows");
    expect(recognizeTab("Sheet3", ["Company", "Phone"])).toBe("call_list");
    expect(recognizeTab("Sheet4", ["Contact", "Title", "Source URL"])).toBe("contact_evidence");
    expect(recognizeTab("Sheet5", ["Foo", "Bar"])).toBe("other");
    expect(recognizeTab("export", ["Company", "Phone"], "Customer sites")).toBe("customer_sites");
  });
});

describe("header mapping", () => {
  it("maps a Salesforce account export", () => {
    const headers = ["Account Name", "Account Owner", "Type", "Billing Street", "Billing City", "Billing State/Province", "Billing Zip/Postal Code", "Website", "Phone", "Account ID"];
    const m = mapHeaders(headers, "salesforce_rows");
    expect(m.accountName).toEqual(["Account Name"]);
    expect(m.owner).toEqual(["Account Owner"]);
    expect(m.accountType).toEqual(["Type"]);
    expect(m.address).toEqual(["Billing Street"]);
    expect(m.city).toEqual(["Billing City"]);
    expect(m.state).toEqual(["Billing State/Province"]);
    expect(m.zip).toEqual(["Billing Zip/Postal Code"]);
    expect(m.website).toEqual(["Website"]);
    expect(m.phone).toEqual(["Phone"]);
    expect(m.salesforceId).toEqual(["Account ID"]);
    const shown = previewMapping(m);
    expect(shown.accountName).toBe("Account Name");
    expect(shown.contactName).toBeNull();
  });

  it("folds first and last name into the contact name and keeps phone types apart", () => {
    const m = mapHeaders(["Company", "First Name", "Last Name", "Job Title", "Phone Type", "Main Phone", "Direct Line", "Email", "Source URL"], "call_list");
    expect(m.contactName).toEqual(["First Name", "Last Name"]);
    expect(previewMapping(m).contactName).toBe("First Name + Last Name");
    expect(m.phoneType).toEqual(["Phone Type"]);
    expect(m.phone).toEqual(["Main Phone"]);
    expect(m.directPhone).toEqual(["Direct Line"]);
    expect(m.title).toEqual(["Job Title"]);
    expect(m.sourceUrl).toEqual(["Source URL"]);
  });

  it("uses tab context: call-note Status is the outcome, a bare Name on a call list is the account", () => {
    expect(mapHeaders(["Account", "Date", "Status", "Notes"], "call_notes").outcome).toEqual(["Status"]);
    expect(mapHeaders(["Account", "Status"], "salesforce_rows").accountType).toEqual(["Status"]);
    const m = mapHeaders(["Name", "City", "Phone"], "call_list");
    expect(m.accountName).toEqual(["Name"]);
    expect(m.contactName).toBeUndefined();
    expect(mapHeaders(["Customer", "Site", "City"], "customer_sites").accountName).toEqual(["Customer"]);
  });
});

describe("value parsing", () => {
  it("maps clear outcomes to the nine call outcomes and leaves free text alone", () => {
    expect(mapOutcome("No answer")).toBe("no_answer");
    expect(mapOutcome("Left voicemail")).toBe("voicemail");
    expect(mapOutcome("VM")).toBe("voicemail");
    expect(mapOutcome("Wrong number")).toBe("wrong_number");
    expect(mapOutcome("Gatekeeper")).toBe("gatekeeper");
    expect(mapOutcome("Spoke with receptionist")).toBe("gatekeeper");
    expect(mapOutcome("Live conversation")).toBe("live_conversation");
    expect(mapOutcome("Gatekeeper - referral to plant manager")).toBe("referral");
    expect(mapOutcome("Callback agreed")).toBe("callback_agreed");
    expect(mapOutcome("Meeting booked")).toBe("meeting_booked");
    expect(mapOutcome("Not interested")).toBe("disqualified");
    expect(mapOutcome("callback_agreed")).toBe("callback_agreed");
    expect(mapOutcome("no answer, no vm")).toBe("no_answer");
    expect(mapOutcome("Spoke briefly")).toBeNull();
    expect(mapOutcome("")).toBeNull();
    expect(mapOutcome("x".repeat(100))).toBeNull();
  });

  it("parses imported dates at noon local so they never shift a day", () => {
    expect(parseImportDate("2026-10-01")!.toISOString()).toBe("2026-10-01T19:00:00.000Z");
    expect(parseImportDate("10/8/2026")!.toISOString()).toBe("2026-10-08T19:00:00.000Z");
    expect(parseImportDate("11/18/26 2:30 PM")!.toISOString()).toBe("2026-11-18T22:30:00.000Z");
    expect(parseImportDate("Oct 2, 2026")!.toISOString()).toBe("2026-10-02T19:00:00.000Z");
    expect(parseImportDate("2026-11-18T16:00:00Z")!.toISOString()).toBe("2026-11-18T16:00:00.000Z");
    expect(parseImportDate("46300")!.toISOString().slice(0, 10)).toBe("2026-10-05"); // Excel serial day
    expect(parseImportDate("2026-02-30")).toBeNull();
    expect(parseImportDate("soon")).toBeNull();
    expect(parseImportDate("2026-10-01", "America/New_York")!.toISOString()).toBe("2026-10-01T16:00:00.000Z");
  });

  it("decides customer status only from what the row says", () => {
    expect(isCustomerRow("customer_sites", null)).toBe(true);
    expect(isCustomerRow("customer_sites", "Active")).toBe(true);
    expect(isCustomerRow("customer_sites", "Former customer")).toBe(false);
    expect(isCustomerRow("customer_sites", "Prospect")).toBe(false);
    expect(isCustomerRow("salesforce_rows", null)).toBe(false);
    expect(isCustomerRow("salesforce_rows", "Customer - Direct")).toBe(true);
    expect(isCustomerRow("salesforce_rows", "Ex-Customer")).toBe(false);
    expect(isCustomerRow("salesforce_rows", "Not a customer")).toBe(false);
    expect(isCustomerRow("salesforce_rows", "Yes", [{ header: "Is Customer", value: "Yes" }])).toBe(true);
    expect(isProspectRow("Prospect")).toBe(true);
    expect(isProspectRow("Customer")).toBe(false);
  });

  it("classifies phones, roles, addresses and time zones", () => {
    expect(classifyPhone("Main").routeType).toBe("facility_switchboard");
    expect(classifyPhone(null, "Direct Line")).toMatchObject({ kind: "direct", routeType: "direct_line", personal: true });
    expect(classifyPhone("Mobile")).toMatchObject({ kind: "mobile", routeType: "direct_line" });
    expect(classifyPhone("HQ")).toMatchObject({ kind: "corporate", routeType: "corporate_office" });
    expect(classifyPhone(null, "Phone")).toMatchObject({ kind: undefined, routeType: "facility_switchboard", label: "Imported number (type not stated)" });
    expect(classifyRole("Packaging Engineer")).toBe("packaging");
    expect(classifyRole("Plant Manager")).toBe("plant_ops");
    expect(classifyRole("Warehouse Lead")).toBe("warehouse");
    expect(splitAddress("6355 Example St, Emeryville, CA 94608", {})).toEqual({ line: "6355 Example St", city: "Emeryville", state: "CA", zip: "94608" });
    expect(splitAddress("7 Pier Rd", { city: "Alameda", state: "California", zip: "4501" })).toEqual({ line: "7 Pier Rd", city: "Alameda", state: "CA", zip: "04501" });
    expect(stateTimeZone("NV")).toBe("America/Los_Angeles");
    expect(stateTimeZone("Texas")).toBe("America/Chicago");
  });

  it("hashes rows canonically: key order, header case and blank cells do not matter; the tab does", () => {
    const a = { "Account Name": "Harbor Snacks", City: " Oakland ", Notes: "" };
    const b = { city: "Oakland", "ACCOUNT NAME": "Harbor  Snacks" };
    expect(canonicalRowJson(a)).toBe(canonicalRowJson(b));
    expect(importRowHash("customer_sites", a)).toBe(importRowHash("customer_sites", b));
    expect(importRowHash("customer_sites", a)).not.toBe(importRowHash("call_list", a));
  });
});
