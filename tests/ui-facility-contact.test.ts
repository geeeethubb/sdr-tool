import { describe, expect, it } from "vitest";
import type { ContactView, RouteView } from "@/lib/api-types";
import {
  buildContactRequest,
  canRestore,
  contactLabel,
  dncOrgId,
  emptyContactForm,
  formFromContact,
  restoreAffectsEveryone,
  retiredReasonLabel,
  routeTypeForPhoneKind,
  routesFor,
  serverContactErrors,
} from "@/components/facility/contactModel";

function route(id: string, over: Partial<RouteView> = {}): RouteView {
  return {
    id,
    facilityId: "fac_1",
    contactId: null,
    routeType: "facility_switchboard",
    label: "Main office",
    phone: { id: "ph_1", e164: "+15107631763", display: "(510) 763-1763", extension: null, kind: "switchboard", status: "active", sourceDate: "2026-11-18" },
    email: null,
    webUrl: null,
    status: "active",
    retiredReason: null,
    retiredAt: null,
    provenance: "saved",
    sourceDate: "2026-11-18",
    sourceUrl: null,
    callable: true,
    ...over,
  };
}

function contact(id: string, over: Partial<ContactView> = {}): ContactView {
  return {
    id,
    facilityId: "fac_1",
    fullName: null,
    title: null,
    targetRole: "Packaging lead",
    roleCategory: "packaging",
    status: "active",
    provenance: "saved",
    email: null,
    referredBy: null,
    routes: [],
    evidenceStatus: "hypothesis",
    ...over,
  };
}

describe("buildContactRequest", () => {
  it("requires something to save for a new contact", () => {
    const { body, errors } = buildContactRequest(emptyContactForm());
    expect(body).toBeNull();
    expect(errors.form).toBeDefined();
  });

  it("validates phone and email", () => {
    const f = { ...emptyContactForm(), fullName: "Dana", phone: "555-12", email: "dana@" };
    const { body, errors } = buildContactRequest(f);
    expect(body).toBeNull();
    expect(errors.phone).toBeDefined();
    expect(errors.email).toBeDefined();
  });

  it("builds a new contact with a phone route, omitting blanks and never inventing a name", () => {
    const f = { ...emptyContactForm(), targetRole: " Fulfillment   lead ", phone: "(510) 868-0142 x12", phoneKind: "direct" as const, source: "call" as const };
    const { body } = buildContactRequest(f);
    expect(body).toEqual({
      source: "call",
      roleCategory: "other",
      targetRole: "Fulfillment lead",
      phone: "(510) 868-0142 x12",
      phoneKind: "direct",
      routeType: "direct_line",
    });
    expect(body).not.toHaveProperty("fullName");
  });

  it("an email-only contact gets an email route", () => {
    const { body } = buildContactRequest({ ...emptyContactForm(), fullName: "Dana Ortiz", email: "dana@example.com" });
    expect(body?.routeType).toBe("email");
    expect(body?.email).toBe("dana@example.com");
  });

  it("a correction sends cleared fields as null and keeps the contact id", () => {
    const f = formFromContact(contact("ct_1", { fullName: "Dana", title: "Plant manager" }));
    f.title = "";
    const { body } = buildContactRequest(f);
    expect(body).toMatchObject({ contactId: "ct_1", fullName: "Dana", title: null, targetRole: "Packaging lead", roleCategory: "packaging" });
    expect(body).not.toHaveProperty("phone");
  });

  it("maps phone kinds to route types", () => {
    expect(routeTypeForPhoneKind("switchboard")).toBe("facility_switchboard");
    expect(routeTypeForPhoneKind("mobile")).toBe("direct_line");
    expect(routeTypeForPhoneKind("toll_free")).toBe("corporate_office");
    expect(routeTypeForPhoneKind("unknown")).toBe("facility_switchboard");
  });
});

describe("routes", () => {
  it("routesFor merges contact + facility lists by id, active first", () => {
    const retired = route("r_old", { contactId: "ct_1", status: "retired", retiredReason: "wrong_person" });
    const active = route("r_new", { contactId: "ct_1" });
    const detail = {
      routes: [route("r_fac"), retired, active],
      contacts: [contact("ct_1", { routes: [retired, active] })],
    };
    expect(routesFor(detail, "ct_1").map((r) => r.id)).toEqual(["r_new", "r_old"]);
    expect(routesFor(detail, null).map((r) => r.id)).toEqual(["r_fac"]);
  });

  it("any retired route can be restored; restoring a disconnected number affects everyone", () => {
    const pairing = route("a", { status: "retired", retiredReason: "wrong_person" });
    expect(canRestore(pairing)).toBe(true);
    expect(restoreAffectsEveryone(pairing)).toBe(false);
    expect(restoreAffectsEveryone(route("b", { status: "retired", retiredReason: "disconnected" }))).toBe(true);
    const dead = route("c", { status: "retired", retiredReason: "manual" });
    dead.phone = { ...dead.phone!, status: "disconnected" };
    expect(restoreAffectsEveryone(dead)).toBe(true);
    expect(canRestore(route("d"))).toBe(false);
  });

  it("maps server validation issues onto contact fields", () => {
    expect(serverContactErrors([{ path: ["phone"], message: "That phone number is not valid" }], "Invalid request")).toEqual({
      phone: "That phone number is not valid",
    });
    expect(serverContactErrors([{ path: ["routeType"], message: "A phone number needs a phone route type" }], "x").form).toMatch(/route type/);
    expect(serverContactErrors(undefined, "Invalid request")).toEqual({ form: "Invalid request" });
  });

  it("labels retire reasons", () => {
    expect(retiredReasonLabel("wrong_person")).toBe("Wrong person");
    expect(retiredReasonLabel("disconnected")).toBe("Number disconnected");
    expect(retiredReasonLabel(null)).toBe("Retired");
    expect(retiredReasonLabel("other_reason")).toBe("other_reason");
  });
});

describe("labels and DNC org", () => {
  it("contact label prefers name, then title, then target role", () => {
    expect(contactLabel({ fullName: "Dan Robinson", title: "Director, Engineering", targetRole: null })).toBe("Dan Robinson · Director, Engineering");
    expect(contactLabel({ fullName: null, title: null, targetRole: "Packaging lead" })).toBe("Packaging lead");
    expect(contactLabel({ fullName: null, title: null, targetRole: null })).toBe("Unnamed contact");
  });

  it("DNC applies to the operator, else brand, else parent", () => {
    expect(dncOrgId({ operatorOrgId: "op", brandOrgId: "br", parentOrgId: "pa" })).toBe("op");
    expect(dncOrgId({ operatorOrgId: null, brandOrgId: "br", parentOrgId: "pa" })).toBe("br");
    expect(dncOrgId({ operatorOrgId: null, brandOrgId: null, parentOrgId: null })).toBeNull();
  });
});
