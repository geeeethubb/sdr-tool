/**
 * Campaigns: after Add to campaign the rep sees the actual added / already-present / held counts, each held facility
 * named with its review reason, mapped duplicates in words, and a link to that campaign's call queue — membership
 * never changes silently. Empty Campaigns offers one next action; members show review status in words.
 */
import { describe, expect, it } from "vitest";
import type { AddMembersResponse, AddPreview } from "../src/lib/api-types";
import { addResultLine, addedMessage, heldLines, mappedMessage, planNoteLines, queueFocusId, queueHref } from "../src/components/campaigns/messages";
import { addPlan, addPreview, callsStartView, campaignView, card, member, planFacility, startSource } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const harbor = card({ id: "fac_harbor", name: "Harbor Provisions (Fixture) — Emeryville site", operatorName: "Harbor Provisions (Fixture)" });
const estuary = card({ id: "fac_estuary", name: "Estuary Kitting Co. (Fixture) — Alameda site", operatorName: "Estuary Kitting Co. (Fixture)" });
const campaign = campaignView([member(harbor, 1), member(estuary, 2)]);
const HELD: NonNullable<AddMembersResponse["held"]> = [
  { facilityId: "fac_dir", name: "Best 30 Wholesale Bakeries in Oakland (sample)", reason: "Directory page title, not a named site" },
];

describe("add result in words", () => {
  it("appends the held count only when the server held facilities back (existing strings unchanged)", () => {
    expect(addResultLine({ added: 2, alreadyPresent: 1, held: HELD, campaign })).toBe("Added 2 to East Bay snacks · 1 already in campaign · 1 held for review");
    expect(addResultLine({ added: 2, alreadyPresent: 0, held: [], campaign })).toBe(addedMessage({ added: 2, alreadyPresent: 0, campaign }));
    expect(addResultLine({ added: 2, alreadyPresent: 0, campaign })).toBe("Added 2 to East Bay snacks");
  });

  it("never claims facilities were already present when everything was held", () => {
    expect(addResultLine({ added: 0, alreadyPresent: 0, held: [...HELD, { ...HELD[0], facilityId: "x" }], campaign })).toBe("None added to East Bay snacks · 2 held for review");
    expect(addedMessage({ added: 0, alreadyPresent: 1, campaign })).toBe("Already in East Bay snacks");
  });

  it("names each held facility with its reason", () => {
    expect(heldLines(HELD)).toEqual(["Best 30 Wholesale Bakeries in Oakland (sample) — Directory page title, not a named site"]);
    expect(heldLines(undefined)).toEqual([]);
  });

  it("says which site a linked duplicate was counted as", () => {
    expect(mappedMessage({ mapped: [{ fromFacilityId: "fac_dup", toFacilityId: "fac_harbor" }], campaign })).toBe(
      "1 selected record is the same site as Harbor Provisions (Fixture) — Emeryville site, so it was counted once.",
    );
    expect(mappedMessage({ mapped: [{ fromFacilityId: "a", toFacilityId: "zz" }, { fromFacilityId: "b", toFacilityId: "zz" }], campaign })).toBe(
      "2 selected records are the same site as another record, so they were counted once.",
    );
    expect(mappedMessage({ mapped: [], campaign })).toBeNull();
    expect(mappedMessage({ campaign })).toBeNull();
  });
});

describe("AddResultNote markup", () => {
  const render = (result: Record<string, unknown>) => tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddResultNote", { result, onDismiss: () => {} });

  it("shows counts, held facilities with reasons, mapped duplicates and Open call queue", () => {
    const html = render({ added: 2, alreadyPresent: 1, held: HELD, mapped: [{ fromFacilityId: "fac_dup", toFacilityId: "fac_harbor" }], campaign });
    const t = text(html);
    expect(t).toContain("Added 2 to East Bay snacks · 1 already in campaign · 1 held for review");
    expect(t).toContain("Held for review, not added.");
    expect(t).toContain("Best 30 Wholesale Bakeries in Oakland (sample) — Directory page title, not a named site");
    expect(t).toContain("same site as Harbor Provisions (Fixture) — Emeryville site");
    expect(html).toMatch(/<a [^>]*href="\/campaigns\/c1"[^>]*>Open call queue<\/a>/);
    expect(html).toContain('data-action="open-queue"');
    expect(html).toContain('role="status"');
    expect(html).toMatch(/<button [^>]*>Dismiss<\/button>/);
  });

  it("positive control: a clean add has no held or duplicate lines", () => {
    const t = text(render({ added: 2, alreadyPresent: 0, campaign }));
    expect(t).toContain("Added 2 to East Bay snacks");
    expect(t).not.toContain("held for review");
    expect(t).not.toContain("same site");
    expect(t).toContain("Open call queue");
  });

  it("the trigger keeps its name and the dialog stays closed until opened", () => {
    const html = tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddToCampaign", { facilityIds: ["fac_1"] });
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*>.*Add to campaign<\/button>/s);
    expect(html).not.toContain('role="dialog"');
  });
});

describe("Campaigns screens", () => {
  it("no campaigns yet: the Calls start's first move, creating an empty campaign behind a disclosure (K15)", () => {
    const render = (props: Record<string, unknown>) => tsxRenderer("src/components/campaigns/CampaignList.tsx")("CampaignsEmpty", props);
    const html = render({ createForm: "FORM", start: callsStartView({ sources: [startSource()] }) });
    expect(html.match(/class="btn btn-primary"/g)).toHaveLength(1);
    expect(html.match(/data-empty-state=""/g)).toHaveLength(1);
    expect(html).toMatch(/<h2[^>]*>No campaigns yet<\/h2>/);
    expect(text(html)).toContain("Select facilities on a list, then choose Add to campaign.");
    expect(html).toMatch(/<a [^>]*href="\/research\/searches\/srch_bakery"[^>]*>Review 2 eligible in Harbor snack &amp; bakery plants<\/a>/);
    expect(html).toMatch(/<details class="disclosure [^"]*"><summary>Create an empty campaign<\/summary>/);
    // Without saved research: Find plants.
    const bare = render({ createForm: "FORM", start: callsStartView() });
    expect(bare).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*>Find plants<\/a>/);
    // Start view unavailable: still one composition with Find plants.
    const none = render({ createForm: "FORM" });
    expect(none.match(/data-empty-state=""/g)).toHaveLength(1);
    expect(none).toMatch(/<a [^>]*href="\/research#find-similar"[^>]*>Find plants<\/a>/);
  });

  it("members show review status and the reason in words, and do-not-contact / needs-a-number as words", () => {
    const held = card({
      id: "fac_held",
      name: "Interactive Properties Map (sample)",
      reviewStatus: "needs_review",
      reviewReasons: [{ code: "directory_or_map_page", text: "Map page; no operator named." }],
    });
    const dnc = card({ id: "fac_dnc", name: "Do-not-call Foods (sample)", dnc: true });
    const html = tsxRenderer("src/components/campaigns/CampaignMembers.tsx")("CampaignMembers", {
      campaign: campaignView([member(held, 1), member(dnc, 2), member(estuary, 3)]),
      onChange: () => {},
    });
    const t = text(html);
    expect(t).toContain("Needs review");
    expect(t).toContain("Map page; no operator named.");
    expect(t).toContain("Do not contact");
    expect(t).toContain("Needs a number");
    expect(t).toContain("Fixture (test data)");
    expect(html).not.toMatch(/\bscore\b/i);
  });
});

/* ------------------------------------------------------------------ */
/* Campaign picker (UC3): the server's plan before anything is committed */
/* ------------------------------------------------------------------ */

const picker = (preview: AddPreview | null, over: Record<string, unknown> = {}) =>
  tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("CampaignPicker", {
    titleId: "pk",
    nameId: "pk-name",
    count: preview?.newCampaign.facilities.length ?? 1,
    preview,
    name: preview?.suggestedName ?? "",
    onName: () => {},
    busy: null,
    onAdd: () => {},
    onCreate: () => {},
    onCancel: () => {},
    ...over,
  });

/** Attributes of the first <a>/<button> whose visible text is `label`. */
const control = (html: string, label: string): string | null => {
  for (const m of html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    if (text(m[3]) === label) return m[2];
  }
  return null;
};

describe("campaign picker preview", () => {
  it("one facility: the title names it, the name is prefilled from the search, the commit says what it does (K16, K17)", () => {
    const html = picker(addPreview([planFacility()]));
    expect(text(html)).toContain("Add Northwind Breads (sample) — Pier bakery to a campaign");
    expect(html).toMatch(/<input[^>]*data-field="campaign-name"[^>]*value="Harbor snack &amp; bakery plants"/);
    const commit = control(html, "Create campaign with 1 facility");
    expect(commit).toContain('data-action="create-campaign"');
    expect(commit).not.toContain("disabled");
    expect(html.match(/class="btn btn-primary"/g)).toHaveLength(1);
    expect(control(html, "Cancel")).not.toBeNull();
  });

  it("several facilities: held ones are named and not counted; linked records count once (K18)", () => {
    const facilities = [
      planFacility({ facilityId: "a", canonicalId: "a", name: "Alpha Foods (sample)" }),
      planFacility({ facilityId: "dup", canonicalId: "a", name: "Alpha Foods (sample)", outcome: "duplicate_in_request" }),
      planFacility({ facilityId: "h", canonicalId: "h", name: "Best 30 Bakeries (sample)", outcome: "held", reason: "Directory page, not a named site" }),
      planFacility({ facilityId: "b", canonicalId: "b", name: "Bravo Snacks (sample)" }),
    ];
    const html = picker(addPreview(facilities, { suggestedName: null, fromSearch: null }), { count: 4 });
    const t = text(html);
    expect(t).toContain("Add 4 facilities to a campaign");
    expect(t).toContain("Held for review, not added: Best 30 Bakeries (sample) — Directory page, not a named site");
    expect(t).toContain("1 selected record is the same site as Alpha Foods (sample), so it was counted once.");
    expect(control(html, "Create campaign with 2 facilities")).not.toBeNull();
  });

  it("outside territory, reference site, do not contact, customer and needs a number are reported, never blocked (decision 3)", () => {
    const ref = planFacility({ name: "Northwind Breads (sample) — Reno plant", city: "Reno", state: "NV", territoryStatus: "outside", notes: ["reference_site", "outside_territory"] });
    const html = picker(addPreview([ref]), { subject: { name: "Northwind Breads (sample) — Reno plant", place: "Reno, NV", note: "Reference site" } });
    const t = text(html);
    expect(t).toContain("Add Northwind Breads (sample) — Reno plant to a campaign Reno, NV · Reference site");
    expect(t).toContain("Reference site — outside the territory");
    // A reference site is not reported twice as outside the territory.
    expect(t).not.toContain("Outside territory — will be queued");
    expect(control(html, "Create campaign with 1 facility")).not.toContain("disabled");

    const mixed = [
      planFacility({ facilityId: "o", canonicalId: "o", notes: ["outside_territory"] }),
      planFacility({ facilityId: "d", canonicalId: "d", notes: ["do_not_contact"] }),
      planFacility({ facilityId: "c", canonicalId: "c", notes: ["customer"] }),
      planFacility({ facilityId: "n", canonicalId: "n", notes: ["needs_number"] }),
    ];
    expect(planNoteLines(addPlan(mixed), 4)).toEqual([
      "1 facility: Do not contact — will not be called",
      "1 facility: Formic customer — routed to the account owner, not queued",
      "1 facility: Needs a number — not callable yet",
      "1 facility: Outside territory — will be queued",
    ]);
    expect(control(picker(addPreview(mixed), { count: 4 }), "Create campaign with 4 facilities")).not.toBeNull();
  });

  it("existing campaigns show the real add count, or the queue entry when every facility is already there (K19)", () => {
    const one = [planFacility({ facilityId: "a", canonicalId: "a" })];
    const there = { ...addPlan([planFacility({ facilityId: "a", canonicalId: "a", outcome: "already_member" })]), campaignId: "c_there", name: "Harbor snacks" };
    const partly = {
      ...addPlan([planFacility({ facilityId: "a", canonicalId: "a" }), planFacility({ facilityId: "b", canonicalId: "b", outcome: "already_member" })]),
      campaignId: "c_part",
      name: "Bakeries",
    };
    const html = picker(addPreview(one, { campaigns: [there, partly] }));
    const already = html.match(/<a [^>]*data-field="already-in"[^>]*>[\s\S]*?<\/a>/)![0];
    expect(already).toContain('href="/campaigns/c_there?f=a"');
    expect(text(already)).toBe("Already in Harbor snacks · Open in queue");
    const add = control(html, "Add 1 to Bakeries 1 already in this campaign");
    expect(add).toContain('data-action="add-to-campaign"');
    expect(add).toContain('data-campaign-id="c_part"');
  });

  it("nothing to add: the commit is disabled with the reason in words (K24)", () => {
    const held = [planFacility({ facilityId: "h", canonicalId: "h", outcome: "held", reason: "Map page" })];
    const html = picker(addPreview(held));
    expect(control(html, "Create campaign with 0 facilities")).toContain("disabled");
    expect(text(html)).toContain("Nothing to add: 1 held for review");
  });

  it("before the preview loads nothing can be committed; a failed preview offers Retry", () => {
    const loading = picker(null);
    expect(loading).not.toContain('data-action="create-campaign"');
    expect(text(loading)).toContain("Checking what will be added");
    const failed = picker(null, { previewError: "Network error", onRetryPreview: () => {} });
    expect(text(failed)).toContain("Could not check what will be added: Network error");
    expect(control(failed, "Retry")).not.toBeNull();
  });

  it("a failed create shows the error with Retry inside the dialog (K21)", () => {
    const html = picker(addPreview([planFacility()]), { error: { msg: "Campaign not created: Server error", retry: () => {} } });
    expect(text(html)).toContain("Campaign not created: Server error");
    expect(control(html, "Retry")).not.toBeNull();
  });
});

describe("after adding: Open call queue lands on the facility's entry (K22)", () => {
  const camp = campaignView([member(card({ id: "fac_a" }))]);

  it("created and replayed (created: false) responses read the same, with ?f= the first added or present facility", () => {
    const plan = addPlan([planFacility({ facilityId: "dup", canonicalId: "fac_a" })]);
    const created = { added: 1, alreadyPresent: 0, held: [], mapped: plan.mapped, plan, campaign: camp, created: true };
    const replay = { ...created, created: false };
    const render = (r: Record<string, unknown>) => tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddResultNote", { result: r });
    expect(render(replay)).toBe(render(created));
    expect(render(created)).toMatch(/<a [^>]*href="\/campaigns\/c1\?f=fac_a"[^>]*>Open call queue<\/a>/);
  });

  it("queueFocusId: plan order, else the first requested not held (mapped to its canonical), else an already-present one", () => {
    expect(queueFocusId({ plan: addPlan([planFacility({ facilityId: "h", canonicalId: "h", outcome: "held" }), planFacility({ facilityId: "x", canonicalId: "y", outcome: "already_member" })]) })).toBe("y");
    expect(queueFocusId({ requested: ["h", "d"], held: [{ facilityId: "h" }], mapped: [{ fromFacilityId: "d", toFacilityId: "canon" }] })).toBe("canon");
    expect(queueFocusId({ alreadyPresentFacilityIds: ["p"] })).toBe("p");
    expect(queueFocusId({})).toBeNull();
    expect(queueHref("c 1", "f/1")).toBe("/campaigns/c%201?f=f%2F1");
    expect(queueHref("c1", null)).toBe("/campaigns/c1");
  });
});

describe("the trigger keeps the caller's selection and its name in every form", () => {
  it("compact (the selection bar) and blocked variants", () => {
    const render = (props: Record<string, unknown>) => tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddToCampaign", props);
    const compact = render({ facilityIds: ["a", "b"], trigger: "compact", suggestedName: "Harbor snack & bakery plants" });
    expect(compact).toMatch(/<button[^>]*class="btn btn-primary btn-sm"[^>]*data-trigger="compact"[^>]*>.*Add to campaign<\/button>/s);
    const blocked = render({ facilityIds: ["a"], blockedReason: "Held for review: confirm the site first" });
    expect(blocked).toMatch(/<button[^>]*disabled=""/);
    expect(text(blocked)).toContain("Held for review: confirm the site first");
  });
});
