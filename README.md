# Formic SDR Workbench

**Build brief for the East Bay pilot.** Nick spends his day making outbound calls for Formic. He wants to open a conversation with someone who understands the work at a plant and leave with a credible next step. A referral to the packaging lead or an invitation to call back on the next production day is a useful outcome. A qualified meeting goes to the territory rep.

After the first research batch, the default screen should answer **“Who should I call next, how do I reach them, and what should I say?”** The main actions are **Call, Log outcome, Next call**. East Bay is the default search territory. Route planning, walk-in eligibility, and visitor hours are outside this build.

## First job: three companies, then three East Bay searches

On a fresh workspace, show **Run first research batch** with the six runs below already defined. Nick launches the whole batch once. Use the same company-research and discovery functions he can use later. Persist each run’s inputs, sources, outputs and status so Nick can reopen any brief or list.

**Runs 1–3 research the named companies nationwide.** Each brief identifies the facility and operator, what is made or handled there, a contact or target role and business phone route if published, a useful Formic comparison or introduction if supported, and one question Nick can ask. Record the strongest evidence and the most important unknown. The following are starting leads to verify.

| Run | Company to research | Operating question and evidence to check |
|---|---|---|
| 1 | **Mary’s Gone Crackers** | Verify the Reno, Nevada cracker plant and Dare Foods’ engineering contact in the expansion filing. Ask who owns the handoff from packaged crackers to shipping cases. [Nevada filing](https://goed.nv.gov/wp-content/uploads/2025/08/6-B.-Marys-Gone-Crackers-Inc.-Board-Packet.pdf) |
| 2 | **World Pantry** | Resolve WP Logistics and its Newark, California operation. The company describes custom kitting across its network. Confirm which programs run in Newark. The Mariani webstore relationship gives Nick a potential introduction to investigate. [Fulfillment services](https://www.worldpantry.com/fulfillment.html) · [Partner shipping locations](https://teapigs.com/pages/wholesale-ordering-and-shipping-faqs) · [Mariani relationship](https://mariani.com/pages/satisfaction-guarantee) |
| 3 | **True Story Foods** | Trace the brand through Vero Foods to Courage Production in Fairfield, California. Verify the plant contact and ask which sealed deli products are packed there. [Vero Foods group](https://www.linkedin.com/company/verofoods) · [Plant capabilities](https://courageproduction.com/production/) · [Facility contact](https://courageproduction.com/contact-us/) |

**Runs 4–6 use those briefs to discover other operating facilities in the East Bay waterfront territory.** Each discovery run takes its reference brief as input and saves its own query, match criteria and results.

| Run | Reference brief | What makes another facility worth investigating |
|---|---|---|
| 4 | Mary’s Gone Crackers | Snack or commercial bakery plants with packaged crackers, cookies or comparable dry products. Look for evidence of bagging, cartoning or secondary case packing. |
| 5 | World Pantry | Fulfillment centers and co-packers handling physical CPG orders, recurring variety packs, kitting or bundling. A brand selling goods online establishes little about who runs its warehouse. |
| 6 | True Story Foods | Protein or chilled-food processors handling sealed retail packs, especially deli meats or sausages. Look for comparable secondary packaging or refrigerated dispatch. |

For each match, give Nick the reference company, the local site address and operator, a source supporting the shared operation, a concise reason to call, and a contact route or next research action. Keep a question mark on any unconfirmed manual work. Exclude the reference companies and their aliases from their own results. If one local facility matches two briefs, retain both explanations and one facility record. Let Nick select results across lists for a single campaign. The reference companies themselves can be called directly with the applicable territory owner.

Return as many local matches as the evidence supports, including zero. An empty list retains the territory and explains what was searched. A missing live provider leaves live runs pending and makes any saved research available with its original date. A failed run can be retried on its own. Reopening the app resumes the batch without duplicating runs or campaign entries.

## A call block in practice

Nick opens the local matches from the World Pantry search and selects a facility with evidence of recurring CPG kitting. The brief offers its published business number and the question “Who oversees packing when the same assortment runs for several customers?” In an illustrative call, the receptionist names the fulfillment lead and suggests Thursday after 10. Nick records the referral and callback in one save. On Thursday the new contact, referrer and reason for calling surface together in his queue.

## Product requirements

| Nick’s action | Required behavior |
|---|---|
| **Start a call block** | Default to due callbacks, then referred or warm contacts with a callable route, then research-backed prospects with a phone number. Keep future callbacks, closed leads and unresolved contact searches out of the active queue. Display one sentence explaining each recommendation. Let Nick skip, reorder and resume. |
| **Research a company** | Accept a name or domain. Identify its industry, product, operating facilities, and likely roles. If several sites match, ask Nick to select one. Return a brief for the selected plant, relevant peers or competitors, and any comparable Formic customer or possible introduction. Named lookup works nationwide and labels out-of-territory results. |
| **Discover similar plants** | Accept an industry, a reference company, a workflow, or a plain-language request such as “East Bay snack makers packing bags into cases.” Return distinct facilities with sourced reasons for the match. Save the original query and its result set. Nick can select any subset to add to a campaign, including accounts still missing a number. |
| **Prepare and place a call** | Keep the contact or target role, phone number and type, fallback route, source date, local time, one opener, and last touch visible together. Use the device’s dialer or copy the number. Opening the dialer alone does not count as a completed call. |
| **Record the outcome** | Offer no answer, voicemail left, wrong number, gatekeeper, live conversation, referral, callback agreed, meeting booked, and disqualified. Allow a live conversation to produce both a referral and a callback in one save. A wrong-person outcome retires the contact–number pairing. A confirmed disconnected number retires the number. No answer and voicemail stay distinct. |
| **Continue the conversation** | Capture who referred Nick, whom to ask for, what he learned, and the agreed next action, owner and due time. Show history across campaigns. Surface due callbacks with the prior notes. Mark an account do-not-contact when requested and suppress it across campaigns. |
| **Hand off to sales** | For a booked meeting, produce an editable Salesforce-ready summary with site, website, contact details, meeting time and zone, territory rep, automation interest, and any confirmed lines, shifts, staffing, pain points, or obstacles. Leave unknown fields blank. Provide copy and CSV export. |

### What belongs in a Formic brief

- **What happens at this address?** Distinguish a production plant, co-packer, distribution center, brand office, and unconfirmed site. Keep the brand, operating company, parent and facility address separately. A shipping address provides a lead to verify.
- **What might be worth discussing?** Tag the product, pack format and potential work step. Examples include loaves going into wholesale cases, sealed deli packs going into cases, or filled jugs coming off a line for palletizing. Include filters for ChemE-relevant processes such as blending, filling, bottling and bagging. Manual handling, volume and staffing remain questions until confirmed.
- **Who knows that work?** Prioritize packaging, plant operations, engineering or warehouse leadership according to the facility. Show the best supported route, whether a direct business line, facility switchboard, corporate office or referral. A target role is useful even when the person’s name is unknown. Email is a fallback.
- **What can Nick say in the first few seconds?** Write one speakable opener and up to two follow-ups. For a switchboard: “Hi, this is Nick with Formic. Who oversees packaging for wholesale orders at the Oakland plant?” For the operator: “Once the bags are sealed, how do they get into shipping cases?” Offer a short voicemail option consistent with the supplied talk track.
- **What does Formic already know?** Keep an internal customer reference, a comparable public deployment, and a potential introduction distinct. Show the matching task and limits of the comparison. Only a documented connection or rep-confirmed relationship can support an introduction suggestion. Label internal customer information for rep use. [Example of a public deployment story](https://formic.co/resources/customer-stories/land-o-frost-enhances-its-production-with-automation)

## East Bay discovery

Start with the Oakland–Alameda estuary, Alameda Point, Emeryville and West Berkeley, including nearby industrial blocks. Keep the territory as editable configuration. Match on the physical facility, using geocoded boundaries when available or verified neighborhoods and addresses as a fallback. A headquarters city alone leaves the territory unverified. Include territory evidence on the detail view. A larger California campaign can use the same search later.

These additional public records support offline calling demos and territory tests. A record enters a discovery list only when the search finds evidence for that comparison. Keep its source date and check Formic account ownership separately.

| Facility | Site evidence or public route | First question to test |
|---|---|---|
| Peerless Coffee & Tea, Oakland | Oakland roasting plant. Office at 260 Oak St., 510-763-1763. [Company](https://www.peerlesscoffee.com/our-story/) · [Office](https://www.peerlesscoffee.com/contact/) | Who runs packing for wholesale coffee orders? |
| Firebrand Artisan Breads, Alameda | Production bakery at Alameda Point. Published company number, 510-868-0142. [Company](https://www.firebrandbread.com/contact) · [Facility record](https://alameda.legistar.com/LegislationDetail.aspx?ID=5818200&GUID=A1CC2338-3F24-44FE-A8B7-A908AB50C676) | How are bagged loaves grouped into wholesale orders? |
| Almanac Beer Co., Alameda | Brewery at Alameda Point. Verify an operations contact before calling. [Company](https://www.almanacbeer.com/alameda) · [Reporting from the brewery](https://www.kqed.org/science/2000483/bay-area-brewery-pulls-co2-from-the-air-to-keep-beer-flowing) | Who owns case handling after a canning run? |
| McLaughlin Coffee, Emeryville | Roastery at 6355 Hollis St. Published company line, 510-428-2951. [Company](https://www.mclaughlincoffee.com/pages/contact-us) | Which bag sizes repeat most often across wholesale orders? |
| TCHO Chocolate, Berkeley | Berkeley chocolate manufacturer. Research the packaging lead or a business phone route. [Factory](https://tcho.com/pages/our-factory) | Who handles the step from wrapped bars to retail cases? |

## Data, implementation and handoff

**Inputs.** The first batch is defined in the app and requires no workbook import. Public evidence above can populate a clearly labeled saved brief when live research is unavailable. When supplied, import `Formic_SDR_Account_Map.xlsx` or equivalent CSVs. The workbook’s *Customer sites* and *Salesforce rows* tabs describe the customer base. *Call list* and *Contact evidence* supply researched targets and citations. *Call notes* can contain prior outcomes. Two optional Salesforce PDF extracts dated November 11, 2026 and `SDR Talk Track - Cold Outbound.pdf` provide context. The extracts each show 25 records and indicate additional records exist. A missing match means **CRM status unknown**. Preserve raw rows and source identity when linking aliases to a site. Store private inputs outside version control.

**MVP stack.** Follow the repository’s existing conventions. For a new standalone project, use Next.js, TypeScript, and SQLite for the initial single-user local pilot. Use server-side routes for research and storage. Give Nick one queue, one brief panel, and a compact outcome form. Put discovery and saved campaigns one click away. Use a white background, charcoal text and Formic orange for the primary action. Counts, sources and timestamps must come from stored records.

**Live research.** Implement a working server-side web search adapter for both discovery and named lookup, with structured extraction and links to supporting pages. Brave Search is a reasonable default. Keep each claim’s source, date, and status, such as published, rep-confirmed, or hypothesis. Retain saved evidence on provider failure and offer retry. Distinguish results from saved data from a successful live search. An optional Apollo action searches for people and enriches the selected contact when configured. Keep API keys server-side. Keep private CRM notes out of public search queries. [Brave Search documentation](https://api-dashboard.search.brave.com/app/documentation/web-search) · [Apollo people search](https://docs.apollo.io/reference/people-api-search) · [Apollo enrichment](https://docs.apollo.io/reference/people-enrichment)

**Persistence.** Store batch and run IDs, each discovery run’s reference brief ID, matched facilities and match evidence. Model organizations and aliases, facilities, contacts and their routes, evidence, saved searches and campaign membership, and call activities with referrals and follow-ups. Use stable identifiers so the same site can appear in two campaigns with one shared call history. Re-importing the same export or retrying a call save should preserve one copy of the corresponding record. A live Salesforce connection can follow the file-based pilot.

**Measure the pilot.** Report completed call attempts, calls that reached a person, calls yielding a named referral or agreed follow-up, and meetings booked. Show counts and denominators. Count a call with both a referral and a callback once when reporting calls that opened a next step. Compare research-to-first-dial time with Nick’s current process during a real calling block.

## Acceptance checks

1. In a fresh workspace the first batch shows Mary’s Gone Crackers, World Pantry and True Story Foods as runs 1–3. With a configured provider, execute all three, open their sourced briefs, then run the three East Bay searches. Verify each discovery query uses the corresponding brief’s operating evidence.
2. Open one result from each nonempty list and trace it to its reference brief, local facility evidence and match reason. An empty run reports zero. Overlapping matches keep their separate reasons and share one call history. Selecting the same site twice adds it to a campaign once.
3. A nationwide lookup can return Reno or Fairfield. East Bay waterfront results must satisfy the configured local boundary. The reference companies and their aliases do not appear as their own discoveries. An imported customer match surfaces the CRM relationship.
4. On re-entry show saved progress. Retry one failed discovery without rerunning successful briefs. With no key, show saved material and pending live work distinctly. A saved, sourced phone route is still callable.
5. From a selected facility, record a referral plus a dated callback, reload and advance to the next call. The callback resurfaces with its context. A corrected contact–number pairing applies across campaigns and other contacts can still use a working switchboard.
6. Verify the editable Salesforce handoff, desktop and narrow-screen controls, and persistence after restart. Campaign selection and research leave all outbound contact under Nick’s control.

## Start the build

Put this README and `CLAUDE_SYSTEM_PROMPT.md` together in the project root. From that directory:

```sh
claude --append-system-prompt-file ./CLAUDE_SYSTEM_PROMPT.md "Read README.md and implement the Formic SDR Workbench MVP. Implement and verify the three named-company runs, their East Bay lookalike searches, and the call workflow."
```

[Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference)

