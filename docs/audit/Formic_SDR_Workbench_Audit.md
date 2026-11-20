# Formic SDR Workbench audit

**For Nick and the SDR team · November 19, 2026**

**Keep the East Bay focus and the depth of the research. Change what a rep sees first.** Before a call, Nick needs to know which physical site he is looking at, why the work there matters, who can route him, and what he can credibly say. The workbench already has many of those answers. It takes too much reading to assemble them, and a few weak records look as actionable as the strongest ones.

## What I would change first

| Priority | Change | Why it matters during a call block |
|---|---|---|
| 1 | Put the reference list on pale orange. Put the first actual facility directly under the match filters. | Nick can move from a known company to a local prospect without reading the search inputs again. |
| 1 | Give every brief one short call-prep section with the best route, opener, and most important unknown. | The rep can speak naturally and avoid claiming a plant does something the research only suggests. |
| 1 | Check facility identity and supporting evidence before a result enters the callable list. | The current list includes a directory title with a phone number. A plausible number makes that error more consequential. |
| 2 | Carry the selected facility, evidence, and next action cleanly through Campaigns, Calls, and Handoffs. | The research pays off when the rep can use it during a call and the territory rep can pick up the conversation. |

## Research should start with the three reference companies

The three-column table is one of the strongest parts of the tool. Mary’s Gone Crackers, World Pantry, and True Story Foods sit beside their briefs and 5, 2, and 8 displayed matches. Keep that relationship visible. The distinction between a reference in Reno, Newark, or Fairfield and a target in the configured waterfront territory is central to how the tool works.

Give the whole **Reference companies** section a pale peach background. Use the company name as the strongest text in each row and the reference city in smaller, dark gray text. Change the clickable **Ready** to **Open brief** and **5 matches** to **View 5 matches**. Once the quality checks below are in place, show the number of distinct eligible facilities and a separate review count. A single line above the table can explain the geography: “Use these companies to find similar plants in the East Bay waterfront territory.”

Below it, keep **Research a company** and **Find similar plants** on white. Group Saved searches and Briefs into a quieter history section. The current home repeats the same three reference companies and their three searches below the forms. Keep that history available without giving it the visual weight of the starting point.

## Company Brief should work with a phone in hand

At the 855 × 643 browser size, the Mary’s brief was about 3,043 pixels tall. **What to say** began around 858 pixels down and **Key unknown** around 2,597. On a 390 × 844 phone, those sections began at 1,382 and 4,153 pixels. Even on a 1440-wide desktop, the two-column layout placed the key unknown about 1,618 pixels down. A rep can reach the suggested contact before learning which premise needs checking.

Use the top of Mary’s brief like this. This is proposed copy drawn from the displayed record.

| First-screen item | Example |
|---|---|
| Account | **Mary’s Gone Crackers** · Reno, NV · Reference outside the target territory |
| What we know | The Nevada filing identifies a cracker production plant in Reno. **View filing** |
| Confirm on the call | How do finished crackers get into shipping cases at this site? |
| Contact route | **Dare Foods engineering contact** · Direct business line in the filing · Eastern time |
| Say this | “Hi, this is Nick with Formic. Who owns the step between finished crackers and shipping cases at the Reno plant?” |
| Actions | **View East Bay matches** as the primary action for this reference. Keep **Add to campaign** available as a deliberate choice. |

Show one recommended route first. Put alternate roles, the corporate structure, voicemail, detailed work steps, and source excerpts in labeled expandable sections. Keep the source for the headline fact one click away. The brief already has a collapsed Sources section. The bigger win is removing the duplication *above* it, where tags, work-step descriptions, role lists, and open questions repeat one another.

Adapt the opener to the evidence. World Pantry is the critical example. Its brief documents Newark as a ship point, says the operator and activity there are unverified, and separately identifies a returns address in Union City. Yet the opener asks who oversees packaging in Newark. A better first question is **“I saw Newark listed as a shipping point. Does your team operate a site there, and who could confirm what work happens there?”** The corporate number is useful for that question even while the physical site is unresolved.

## East Bay Matches should make facilities easy to compare

The snack search opens with 13 “From the brief” bullets before the filters. Its first facility name begins about 728 pixels down on wide desktop, 766 pixels down in the original browser, and 1,176 pixels down on the phone. The first screen spends most of its space explaining the query Nick just chose.

Move the reference inputs inside the existing **Match criteria** disclosure. Lead with the territory, reference, eligible count, and filters. Give each result a consistent reading order: **facility and city → why it matches → route or next step**. On wide screens align these as columns. On a phone make them three short lines. Put the full address, other searches, additional sources, and alternate contacts behind **Details**. Explain “Company peer” and “Workflow comparison” once beside the filter so a shared process does not imply the same product or customer need.

**Example result using Firebrand’s saved record**

| Facility | Why it fits | Route and next step |
|---|---|---|
| **Firebrand Artisan Breads** · Alameda Point | A 2022 city record lists a production bakery, flow wrapper, and slicer. Current manual packing is unknown. | Published company line · Ask for the production or packing manager. **View evidence** |

The filter and selection behavior is worth keeping. **Needs a number** narrowed the snack list from five to one. Searching **Firebrand**, opening its facility, and choosing **Back** restored the search. One edge needs attention: the UI showed **0 of 5** alongside **1 selected** and an enabled **Add to campaign** when a later filter hid the selected row. Say **1 selected outside these filters** and offer **Review selection** before adding.

## Credibility issues a rep will notice

These are findings from the displayed records and excerpts. They identify what the interface can substantiate. They are not an independent verification of companies or phone numbers.

| Observed in the app | How it could affect an SDR | Change |
|---|---|---|
| **Best 30 Wholesale Bakeries in Oakland, CA with Reviews** appears as an Oakland facility, company peer, and callable switchboard. **Interactive Properties Map** appears as a protein facility. | A directory or map title can become a prospect with a script attached. | Require a named operator or facility tied to a physical site. Send unresolved records to **Needs review** and retain the source for correction. |
| World Pantry’s two results are **TCHO Chocolate** and **Connect**. Both use tcho.com and the same base street address. The search asks for fulfillment or co-packing, while the displayed evidence describes chocolate production. | Two rows can imply two prospects. A shared CPG category can also imply evidence of kitting that the records do not show. | Review likely duplicates using operator, domain and normalized address. Distinguish a documented workflow from a loose product comparison. A search can legitimately return zero confirmed local peers. |
| Mary’s snack search says **Produces seafood** from an FAQ. Its expanded Sources panel supports a snack claim with a navigation link titled **Snack Generator**. | A citation badge can make irrelevant text look like evidence about plant operations. | Require the excerpt to affirm the claim at the stated scope. Keep failed or ambiguous extractions out of match reasons and scripts. |
| Firebrand’s 2022 equipment list sits beside November date chips. Its record labels a company-footer number **Facility switchboard**. Mary’s contact list includes **Before Madhu Bangalore**. | A rep may assume equipment is current, a general line reaches the plant, or an extracted phrase is a verified person. | Separate source publication date, research/check date, and rep confirmation. Preserve the documented route type. Review malformed names before showing them as contacts. |

Keep three concepts distinct in the interface: **where the record came from** (live search or saved public record), **what the evidence supports** (this site, company-wide, historical, or unknown), and **what the rep can do** (call a documented route, verify the site, or research a number). The existing provenance labels and claim-level links are valuable. Place each beside the fact or action it qualifies.

## The rest of the workbench

| Surface | What I saw | Recommended change |
|---|---|---|
| **Facility detail** | Firebrand was about 3,728 pixels tall at the original width. Three match contexts repeat source excerpts. The territory check has a useful zone, method, and address. Contacts support correction. | Put site, zone, current contact route and next action in the header. Show the match context Nick came from first. Expand other matches and repeated evidence on demand. Keep CRM and do-not-contact status visible where a rep can act. |
| **Campaigns** | The empty page offers a name field and **Find facilities in Research**. Selecting a match reveals the campaign picker, including a new-campaign field. | Give the empty state one clear entry into Research. When the rep adds facilities, show added, already present, and any held for review, then offer **Open call queue** for that campaign. |
| **Calls** | The empty queue has useful filters for callbacks, referrals, and new facilities. “Queue clear” and the adjacent empty detail pane repeat the same message. | Use one empty state that distinguishes an empty campaign from a cleared call list. In the populated view, prioritize due time and time zone, route, one opener, last note, and **Log outcome**. |
| **Handoffs** | The empty screen shows **No handoffs yet** and a disabled CSV export. | Explain when a handoff appears and link to Calls. In a populated handoff, lead with meeting time, who agreed to what, owner, and the next commitment. |
| **Pilot metrics** | Date filters work. The page distinguishes opening a dialer from completing an attempt, but a fresh account shows two tables of zeroes and dashes. | Lead with completed attempts, people reached, and next steps. Show denominators in plain language. Give a fresh pilot one line about when data appears, with the detailed tables available underneath. |
| **Workflow** | Six illustrated steps describe the whole process. Step one points to **Run first research batch**, a control absent from the completed Research screen. | Make the instruction state-aware. Once briefs exist, link directly to the reference list or a saved match set. Explain that checking a box selects a facility for a campaign and clicking its name opens the record. |
| **Settings and navigation** | Settings shows provider setup, four detailed territory zones, polygon coordinates, and CRM import. At the original width the three utility destinations are icon-only. | Show the four territory zones and provider states in a compact summary. Expand individual zones to edit, with polygon coordinates under advanced settings. Give utility destinations discoverable text labels or a labeled More menu. |

## Workflow should double as the SDR’s operating manual

**Yes, the current guide leaves a training gap.** It moves from “Run the research” straight to “Check a match.” The illustrations do a good job of showing which buttons to press. A first-time rep still has to figure out how to interpret a Company Brief, when to question a result, and what to do when the contact route or physical site is uncertain. Those decisions affect the quality of the call.

Keep the six-step overview at the top as a compact **Quick start**. Under it, give reps a linked **Task guide** with expandable chapters. A rep should be able to jump directly from a Company Brief to **How to read this brief** and return to the same record. Each chapter should give a starting point, the exact controls, the judgment the rep needs to make, and the visible result. Show one worked example wherever the decision is easy to get wrong.

| SOP chapter | What a new rep should be able to do after reading it |
|---|---|
| **Research a company or find similar plants** | Choose a named lookup or a territory search, select a reference brief, read the run status, and reopen a saved search. Recognize why a reference company can be outside the waterfront territory. |
| **Read a Company Brief** | Identify brand, operator, physical site, territory, best available route, and most important unknown. Open the source behind a site claim. Choose between researching a local match, qualifying the reference by phone, and checking an unresolved site. |
| **Compare East Bay matches** | Distinguish a company peer from a workflow comparison. Filter by route, process, or search text. Open the facility name for evidence. Use the checkbox to select it and verify which records will go into the campaign. |
| **Check a facility and its contact routes** | Read the zone and CRM status, distinguish a direct contact from a corporate or facility number, correct a route with its source, and recognize a do-not-contact restriction. Explain the fallback when optional contact lookup is unavailable. |
| **Build and resume a campaign** | Add selected facilities to a new or existing campaign, interpret duplicates or held records, and open the campaign’s queue. |
| **Make a call and record the outcome** | Pick the right role and opener, use the available dial or copy action, distinguish a dial from a completed attempt, and log the actual outcome. |
| **Resume a referral, callback, or handoff** | Record who referred whom and the local callback time, resume the conversation with notes, then find and export the handoff when a meeting is booked. |
| **Review pilot results and maintain the territory** | Choose a date range, interpret counts and denominators, locate provider status, and find territory edits and CRM import preview. Put setup details in a separate admin subsection. |

**Worked SOP example · Read World Pantry’s brief**

1. From **Research**, open **World Pantry → Company brief**. Read the site line first: Newark appears as a ship point, and the operator at that location still needs confirmation.
2. Open the evidence for the ship point. The separate Union City returns address establishes a different fact. Keep the two locations distinct in your notes.
3. Read the route label. The wholesale department’s corporate number is a route to ask for help. It does not establish that you have reached the Newark floor.
4. Ask, “Does your team operate the Newark shipping point, and who can confirm what happens there?” If a person identifies a site or owner, record who supplied the information using the contact or outcome workflow.
5. If the goal is local prospecting, open **East Bay matches**. Check whether any result has evidence of the requested fulfillment or kitting work before adding it to a campaign.

Test the guide by giving a new rep that brief with no verbal coaching. They should be able to identify the usable route, say what remains uncertain, and choose a sensible next action. A short contextual help link on Briefs, Matches, and Calls will be easier to find during a call block than a long manual the rep has to read from the beginning.

## Visual direction

| Element | Proposed treatment |
|---|---|
| Backgrounds | Warm off-white page `#F8F7F4`, white working surfaces, pale orange `#FFF3E8` for the reference list and one call-prep area. Use a thin warm border `#E8D5C5` on tinted sections. |
| Text and actions | Charcoal `#242321` for primary text, muted charcoal `#58534F` for metadata. Use dark burnt orange `#963C0D` for an actionable link or a primary button with white text. Keep statuses labeled in words. |
| Type and space | Start with 16 px body text, 14 px metadata, 18–20 px section headings, and roughly 1.5 body line height. Allow 24–32 px between sections, 16–20 px inside them, and about 65–75 characters per line for prose. Keep comparison rows compact. |
| Interaction | Use visible keyboard focus, real headings, full text labels on disclosures, and independent checkbox and facility-link targets. Keep the document and keyboard reading order aligned with the visual layout at each breakpoint. |

## How to tell if the changes help

Give Nick and another rep the same three tasks on the current and revised build. Time from opening the page to the answer or action. Record wrong-account selections and unsupported statements as well as elapsed time.

1. **Choose a local prospect.** Starting at Research, identify an Alameda facility, say why it fits, and open the supporting evidence. Target: 30 seconds, one relevant source, correct territory.
2. **Prepare the first sentence.** Starting at World Pantry’s brief, identify the route and say the opening question. Target: 20 seconds, with no assumption that Newark operates a packaging line.
3. **Carry the conversation forward.** In a test campaign, add one eligible site, log a referral with a Pacific-time callback, reopen it, and prepare a meeting handoff. The next rep should see the right person, timing, source, and next commitment without searching the brief again.

**Audit coverage.** I inspected all seven navigation destinations, all three reference briefs and their match sets, the saved public-record search, and Firebrand’s facility detail. I exercised filtering, zero results, selection, the campaign picker, facility navigation and return, source expansion, the contact-correction form, and the metrics date range. I checked the research layouts at 390 × 844, 855 × 643, and 1440 × 900. Campaigns, Calls, and Handoffs were empty. Their populated flows were represented in the Workflow guide. Successful saves, callbacks, CSV export, fresh provider runs, and CRM imports remain implementation-test items. The audit used existing records and left the live app data intact.
