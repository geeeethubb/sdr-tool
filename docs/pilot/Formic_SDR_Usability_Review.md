# Would a Formic SDR use this?

**Yes for call prep. I’d pilot it with Nick before making it the team’s daily call queue.** If I had ten minutes before calling an Alameda bakery, I’d open this. It gives me the facility, a company line, the role to request, and enough evidence to ask a sensible question. If I opened it at the start of a prospecting block, the first thing I’d see in Calls is “Nothing to call.” I have to know that Research already has usable prospects and that adding one to a campaign unlocks the queue.

**The next release should help Nick get from a saved search to one well-prepared call.** I’d spend the next development pass on that path before adding accounts, dashboards, or more research providers.

## What I found by trying it

I reviewed the November 20, 2026 build at desktop and phone widths. I followed the three reference searches, opened Mary’s brief, inspected an eligible facility and an unresolved directory result, selected Firebrand, and opened the campaign picker. I also reviewed the empty Calls, Campaigns, Handoffs and Pilot metrics screens and the Workflow guide. The workspace had no campaigns or completed calls. The populated call, callback and handoff flows below are based on the guide and are proposed pilot tests. The walkthrough ended before creating a campaign, initiating outreach or saving an outcome. The evidence dates in this review are what the app displayed.

| When I’m the rep | What the workbench showed me | My decision |
| --- | --- | --- |
| I need a plant to call | Calls had four zero-count filters. Research had two eligible snack and bakery matches and a separate saved list with five eligible facilities. Firebrand and TCHO appeared in both. | Open a saved list. Adding the counts together would overstate my pipeline. |
| I have to choose between Firebrand and TCHO | Firebrand’s Alameda baking and mixing were documented in 2022. TCHO’s row showed a comparable product and a company line with a source dated 2021. | I’d try Firebrand first for this search. I have a site-specific reason to ask about packing. TCHO is a weaker lead for this particular workflow. |
| I’m about to speak to reception | Firebrand’s number is labeled as a general company line. The app tells me to ask for the Alameda site, then the production or packing manager. | I’d use that routing instruction verbatim. It saves me from asking a corporate receptionist a plant-floor question. |
| I want another co-packer | World Pantry’s search returned zero matches and explained why one result failed validation. True Story’s search had three records needing review. | These are different jobs. I’d revise the first search and investigate a named processor in the second. |

## What I’d keep

- **The reference-company panel.** The pale orange gives Research a recognizable starting point. Mary’s in Reno and the matching plants in the East Bay are a useful pairing. Preserve that distinction wherever the rep can add a facility.
- **The route type and role to ask for.** A published company number, a site switchboard and a named contact lead to different conversations. The product already has the vocabulary and supporting sources.
- **The ability to hold weak matches.** The unresolved directory record had a disabled campaign action and an explanation. That protects the rep. A plausible-sounding business name alone shouldn’t clear a record.
- **The operating guide.** It now has six illustrated quick-start steps, eight chapters, a Company Brief chapter and a working contextual link back to Mary’s brief. More general instructions would have little value. The next improvement belongs on the work screens.

## First release priorities

### 1. Give an empty call queue a useful first move

**Observed.** Calls showed “Nothing to call” beside “No campaigns yet.” Its only next step led to the Research landing page. Campaigns explained selection more clearly, but sent me to the same place.

**Edit.** Use one empty state. For the observed data, I’d write **“Build your first call list”** with a primary action **“Review 2 snack & bakery matches.”** Take me directly to the saved results with the two eligible rows. Keep **“Find other plants”** secondary, and offer the curated five-facility list as another source. Compute labels from current data. Never add a plant just because I opened a list.

**Handle the other mornings, too.** An existing campaign with callbacks due should open on those commitments. A finished queue should let me choose another campaign. A filter with zero results should let me clear the filter. If the workspace has no eligible research, send me to a scoped search. Each case deserves its own next step.

### 2. Change the first action on an out-of-territory reference brief

**Observed.** Mary’s Reno brief opens with “Call prep,” shows a parent-company contact in Eastern time and gives Nick a script about Reno. “View East Bay matches” appears below those details. “Add to campaign” opens the campaign picker even though the brief labels Reno outside the territory.

**Edit.** Put **“Reference site · Reno, NV · Outside your territory”** beside the title. Lead with **“Review 2 eligible East Bay plants”**, followed by the product or process that connects them. Put Reno contact details and its script under **“Contact the reference company.”** If Formic permits reference accounts in campaigns, keep that deliberate route and name the site in the picker. Apply the normal call-prep layout when the brief is for a target in the rep’s territory.

**Pass condition.** From the brief’s first screen, a new SDR can identify which site is in Reno, where the local prospects are, and which action opens them.

### 3. Make the first thing I can say as trustworthy as the evidence

**Observed.** Firebrand’s details mark bagging and manual case packing as unconfirmed, yet its suggested question opens with “How are bagged loaves grouped into wholesale orders?” The question assumes bagging. The 2022 source and the contact-page retrieval date are both useful, but they answer different questions.

**Edit.** Put three short lines on eligible facility records and carry them into Calls. For Firebrand I’d use:

| Rep cue | Example copy |
| --- | --- |
| Why this site | “Alameda records documented baking and mixing here in 2022. Current packing method unknown.” |
| Who to ask for | “Company line. Ask for the Alameda bakery, then the production or packing manager.” |
| What to say | “Hi, this is Nick with Formic. I’m trying to reach whoever oversees packing at the Alameda bakery. Are you the right person?” Once routed, ask “How do finished loaves get packed for wholesale orders today?” |

Keep the evidence year next to the claim, the route type next to the number, and the full source one action away. Move the historical relabeling note (“Was labeled Facility switchboard…”) into route details. For a directory result, lead with **“Verify facility identity”** and the missing evidence. Showing “Production plant · Published” as a headline underneath an unresolved identity invites the wrong conclusion. A name correction alone should never be presented as proof of a process.

### 4. Let me compare prospects before teaching me the taxonomy

**Observed.** The snack search has two useful rows. Above them are metadata, criteria, filters, the help link and a glossary. Firebrand’s fit sentence repeats “baking and mixing on site.” “View 2 matches” on Research opens a screen containing two eligible and two held records.

**Edit.** On Research, use **“Review 2 eligible”** with **“2 more need review.”** On results, lead each row with facility and city, one site-specific reason with its evidence date, and one contact route or missing item. Default the glossary closed, keep the three match definitions accessible, and label the row disclosure **“Evidence & details.”** Keep match kind visible as a secondary label. Keep the existing Process filter available for larger lists. The first two rows should make it clear why one plant is worth trying ahead of the other without an invented fit score.

### 5. Finish the selection-to-campaign transition

**Observed.** Selecting Firebrand exposed “1 selected,” “Review selection,” “Add to campaign,” “Clear selection” and a sentence repeating the selected facility. The first-campaign dialog offered a blank “New campaign” field and a generic “Create” button. The guide already illustrates an “Open call queue” success action.

**Edit.** Pre-fill an editable name from the search, such as **“East Bay snack & bakery.”** Label the commit **“Create campaign with 1 facility.”** When adding to an existing campaign, name it and show how many facilities will actually be added. Reuse the existing queue link after success. An already-added facility should take me back to the relevant queue entry without creating a second one. Keep the rep’s results, filters and selection on cancel or return.

### 6. Give zero-result and held-result searches different recovery paths

**Observed.** World Pantry explained that a result lacked evidence of the requested work at a named site. “See what was removed” lets me audit that decision. It doesn’t let me change the request there. True Story already has a “Review them” link, but a named processor and “Interactive Properties Map” both appear as facility-style rows.

**Edit.** Add **“Edit this search”** to the zero-result state. Restore the original query, reference and territory, let Nick revise the process wording, then run only on submission. Keep the original run available. For held results, show the missing fact in the row. Put identifiable businesses with a specific question first. Group directories and maps as **“Sources needing a business name.”** Preserve their URLs and the review decision path. Never loosen eligibility to make the empty state disappear.

## Design edits for the rest of the workday

| Surface | Change I’d make | How I’d judge it |
| --- | --- | --- |
| Research on a phone | At phone width, dates wrap in both columns of each reference. The three references fill the first screen and push the search forms below it. Put **“Find plants”** and **“Research a company”** beside the heading as shortcuts. Use one metadata line only when both records share provenance and date. | I can reopen a saved list or start my own search from the first screen. Different dates stay attributable to the right record. |
| Results on a phone | The sticky selection bar occupied the bottom of the screen and repeated Firebrand’s name. Keep the count and **“Add to campaign”** visible. Put names, review and clear in an expandable selection summary. Leave bottom padding for the final result. | I can read the selected plant’s route, reach the last row, and undo a selection with touch or keyboard. |
| Facility detail on desktop | Firebrand’s large peach call-prep card put address and long source lines above the next action. Keep the peach cue, move the role, number, local time and opener to the top. Put evidence and contact maintenance below. | I can read the opener while dialing. I can still see a stale source or company-line caveat without opening a second page. |
| Calls, referrals and callbacks | Keep the guide’s **“Save & next”** flow. For an agreed callback, show person, referrer, promised time and time zone together. Distinguish a future callback from an actionable call. For the rep’s return, surface their prior note before offering a generic opener. | A second SDR can resume a callback without asking the prospect to repeat the last conversation. Verify with a disposable campaign. |
| Handoffs and metrics | Handoffs already explains that “Meeting booked” creates a draft. Check that the populated draft carries the facility, contact, owner, next commitment and unverified workflow. Keep the useful distinction between opening a dialer and saving an attempt. | The territory rep can prepare for the meeting from one draft. A dialer open or duplicate save doesn’t inflate completed attempts. |
| Workflow and navigation | Keep Calls, Research and Campaigns easy to reach. Retain the contextual guide links and return target. In the guide, use the step names reps see in the revised UI and dynamic counts or clearly labeled examples. | A new rep can open “How to read this brief” and return to the same company. A repeat user can complete the task without opening the guide. |

### Where workspaces fit

I like the idea of **Nick · East Bay** as a saved set of defaults. Territory, industry or process focus, and optional reference companies are enough for a pilot. Let reps review the active scope before searching and edit it when needed. Keep onboarding skippable. The existing Settings page already has territory zones and editing controls. Establish whether those settings are shared before exposing them as personal preferences. I’d pilot the daily call path first, then use a second rep to test which defaults actually need to differ.

## How I’d decide if it’s ready for Nick

Give Nick and one SDR unfamiliar with the product the following tasks. Have them work without coaching. The times are proposed pilot targets, not measurements from this walkthrough.

| Task | Proposed success signal |
| --- | --- |
| Start in empty Calls and prepare one local bakery for a call. | Within 90 seconds, open an eligible Alameda facility in a campaign queue. No reference company or held record enters the list by accident. |
| Explain why you’re calling Firebrand, whom you’ll ask for, and what you’ll say. | Within 20 seconds of opening the facility, distinguish the 2022 site evidence from the current packing question and identify the company line. |
| Recover from World Pantry’s zero results. | In at most two actions, reach an editable search with the same reference and territory. Explain why the original candidate was removed. |
| Using test records, log a referral for a callback at 10 a.m. Pacific, reopen it when due, then book a meeting. | The referred person, referrer, local time and prior note survive the return. One saved attempt per outcome and one handoff for the booked meeting. |

The most revealing question afterward is **“At what point would you have opened another tab or gone back to your old process?”** Fix that point before expanding the workspace feature.
