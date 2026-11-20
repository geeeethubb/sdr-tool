# Formic SDR Workbench · Design guide

Use this guide with `README.md` and `CLAUDE_SYSTEM_PROMPT.md`. Design for Nick’s twentieth call of the morning. He should be able to glance at the screen, see who to call, read the opener aloud, and capture the next step while the person is still talking.

## Visual direction

Take the **scan pattern from YC’s Startup Directory**: a searchable list, filters named after real attributes, and records whose key fields occupy the same positions. Take the **identity from Formic**: industrial geometry, strong contrast, white space, and orange used deliberately. Apply those ideas to a working sales tool. [YC Startup Directory](https://www.ycombinator.com/companies) · [YC’s description of its directory](https://www.ycombinator.com/blog/the-yc-directory/) · [Formic](https://formic.co/)

| Element | Implementation |
|---|---|
| Color | Use existing Formic brand tokens if available. Suggested UI fallbacks: white `#FFFFFF` canvas, warm gray `#F6F5F2` secondary surface, charcoal `#202623` text, `#D9DDDA` dividers, orange `#FF681D` accent. These are proposed app colors. Use charcoal lettering on bright orange. Reserve filled orange for the primary action in the current view. |
| Type | Use the project’s existing Formic sans-serif or fall back to Inter. Set most text at 14–16 px. Give the selected company and phone number more weight. Use tabular numerals for numbers, callback times and counts. |
| Layout | Align repeated fields in rows. Use thin dividers, restrained corners and comfortable click targets. Keep the selected row visible when its brief opens. On mobile, use a list → brief → outcome flow and preserve the list’s scroll position. |
| Visual cues | Use a consistent outline icon set for phone, referral, callback, evidence and retry. Pair meaningful states with a short label. Use a brief activity timeline only when there is history. Keep charts, photography, hero banners and decorative counters off the calling screen. |

## Four tabs

| Tab | What Nick sees and does |
|---|---|
| **Calls** | Returning-user home. A queue on the left and the selected facility on the right. Each row shows company, city, and the one reason it is up next, such as **Callback · 10:00 AM PT**. In the brief, keep the person or target role, number and route type, one reason to call, and one speakable opener above the fold. Put **Call** beside the number. Keep **Log outcome** handy and reveal sources and older activity on demand. |
| **Research** | Fresh-workspace entry. Show **Run first research batch** above three rows. Use the columns **Reference company**, **Company brief**, and **East Bay matches**. Each row connects one of the three named companies to its own local search. Use icons plus short states such as **Ready**, **Running**, **Retry**, or a real result count. Let Nick open either cell. A completed search with zero matches shows **0 matches**. A search awaiting credentials shows **Setup needed**. |
| **Campaigns** | A list of saved call lists with actual counts and last activity. Inside a campaign, use the same facility rows and brief as Calls. In Research, selecting results reveals **Add to campaign**. A facility matching two reference companies keeps both reasons in its detail view. |
| **Workflow** | A permanent, plainly labeled tab that teaches the site. Use the literal walkthrough below and small previews made from the actual controls. Each step links to its screen. Nick chooses when to open it. |

Use the Research rows in this order: **Mary’s Gone Crackers**, **World Pantry**, **True Story Foods**. The three briefs run first, followed by their respective East Bay searches. Show the shared workflow in the result itself. For example, **Recurring variety-pack assembly** tells Nick more than a generic fit score.

## Copy and interaction

- Put the controls directly under the title. Under **Calls**, show the queue filters. Under **Research**, show the batch action. Remove subtitles that explain obvious controls.
- Give every line on a working screen a job: identify a record, support a call, enable a decision, or explain a state Nick must act on. Keep the opener, contact type, source status and callback time legible. Longer operating evidence belongs behind **Sources**.
- Use direct labels: **Call**, **Copy number**, **Log outcome**, **Add to campaign**, **Save & next**. Icon-only utilities need an accessible name and keyboard focus. A useful empty state can be as short as **No callbacks due**.
- Keep outcome entry beside the call context. Selecting **Referral** reveals the name and role fields. **Add callback** reveals the date, time and zone in the same form. The primary action becomes **Save & next**. On save, advance once and retain the referral and callback together.

## Workflow tab · ready-to-use copy

| Step | Instruction |
|---|---|
| **1. Run the research** | Open **Research** and choose **Run first research batch**. You’ll get a brief for each reference company, followed by its East Bay matches. |
| **2. Check a match** | Open **East Bay matches** beside a company. Each row shows the facility, why it fits, and whom to ask for; choose **Details** for the source. |
| **3. Build a call list** | Select the facilities you want, choose **Add to campaign**, then open that campaign to start calling. |
| **4. Make the call** | Choose a facility and press **Call**. Use the opener beside the number. If you reach the main office, ask for the role shown. |
| **5. Keep the next step** | Choose **Log outcome**. If someone gives you a name and a time to call back, select **Referral** and **Add callback**, enter both, then choose **Save & next**. |
| **6. Pick up the conversation** | Open **Calls** when the callback is due. The person’s name, who referred you, and your prior notes will be there. For a booked meeting, open its handoff for the territory rep. |

## Original app logo

Claude owns the logo design. Sketch two simple silhouettes, choose the more legible one, and implement it as a local SVG with a matching favicon. A promising direction is a speech bubble whose lower edge forms one squared carton corner: a conversation about something made in a plant. Keep one strong silhouette and one color. Test it at 16 px in a browser tab, at 24 px beside **SDR Workbench**, and in monochrome. Keep it distinct from Formic’s corporate mark and YC’s orange square. The review happens during development. The app displays the chosen mark.

## Visual acceptance

1. At 1280 × 800, open a queued facility. Nick can see the contact route, phone number, reason to call, opener, and **Call** without scrolling.
2. At 390 px wide, complete a referral and callback with no horizontal scrolling or obscured save button. Preserve the selected facility when navigating back.
3. Test keyboard selection, visible focus, accessible names, text contrast, and status recognition without color. Verify elapsed runs, missing numbers, empty lists and provider failures are distinguishable.
4. Walk through the **Workflow** tab from a fresh workspace. Every step must name a visible control that works. Review desktop and mobile screenshots and remove any explanatory subtitle from the daily-use tabs.

