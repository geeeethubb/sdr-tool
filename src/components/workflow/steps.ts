/**
 * Workflow tab content. Step titles and instructions are the literal copy from DESIGN.md
 * ("Workflow tab · ready-to-use copy"); tests/workflow-copy.test.ts compares them with the table verbatim.
 * Bold runs are the names of visible controls / screens and render as <strong>.
 * Step 1 adapts to a workspace whose batch has already run (researchState.ts); the copy here is the fresh workspace.
 */

/** A run of instruction text; `b` marks a bold control or screen name. */
export type CopyPart = string | { b: string };

/** "reopen" is step 1 once the batch has run (the fresh-workspace copy and its "research" preview are DESIGN.md's). */
export type PreviewId = "research" | "reopen" | "match" | "campaign" | "call" | "outcome" | "callback";

/** Labels the "reopen" illustration shows: the ones on the rep's own Research tab (researchState.ts). */
export interface ReopenPreviewData {
  brief: string;
  matches: string;
  /** The cells are links (a finished result) rather than states. */
  briefOpens: boolean;
  matchesOpens: boolean;
  /**
   * The small link kept beneath a state that opens nothing, as on Research: "Saved brief · Nov 18, 2026" under
   * "Setup needed". Absent when the cell has none.
   */
  briefBeneath?: string;
  matchesBeneath?: string;
  /** "Running · 2 of 6" while the batch works. */
  progress: string | null;
}

export interface WorkflowLink {
  href: string;
  /** Visible link text, always "Open <screen>" (or "Open <company> brief" for the adapted first step). */
  label: string;
}

export interface WorkflowStep {
  n: number;
  /** Literal title from DESIGN.md, including its number, e.g. "1. Run the research". */
  title: string;
  instruction: CopyPart[];
  links: WorkflowLink[];
  preview: PreviewId;
  /** Accessible description of the illustration (previews are images, not controls). */
  previewLabel: string;
  /** Labels for the "reopen" illustration. */
  previewData?: ReopenPreviewData;
}

const RESEARCH: WorkflowLink = { href: "/research", label: "Open Research" };
const CAMPAIGNS: WorkflowLink = { href: "/campaigns", label: "Open Campaigns" };
const CALLS: WorkflowLink = { href: "/calls", label: "Open Calls" };
const HANDOFFS: WorkflowLink = { href: "/handoffs", label: "Open Handoffs" };

export const WORKFLOW_STEPS: readonly WorkflowStep[] = [
  {
    n: 1,
    title: "1. Run the research",
    instruction: [
      "Open ",
      { b: "Research" },
      " and choose ",
      { b: "Run first research batch" },
      ". You’ll get a brief for each reference company, followed by its East Bay matches.",
    ],
    links: [RESEARCH],
    preview: "research",
    previewLabel:
      "Example of the Research screen: the orange Run first research batch button above the Reference companies section, with a row in the columns Reference company, Company brief and East Bay matches. After the run the brief cell reads Open brief and the matches cell reads View 2 matches, 2 eligible.",
  },
  {
    n: 2,
    title: "2. Check a match",
    instruction: [
      "Open ",
      { b: "East Bay matches" },
      " beside a company. Each row shows the facility, why it fits, and whom to ask for; choose ",
      { b: "Details" },
      " for the source.",
    ],
    links: [RESEARCH],
    preview: "match",
    previewLabel:
      "Example of an East Bay matches row: the facility name and city, why it fits with the shared workflow Recurring variety-pack assembly in bold and the label Workflow comparison, the route Facility switchboard with Ask for: Fulfillment lead, and the open Details showing a source chip.",
  },
  {
    n: 3,
    title: "3. Build a call list",
    instruction: ["Select the facilities you want, choose ", { b: "Add to campaign" }, ", then open that campaign to start calling."],
    links: [RESEARCH, CAMPAIGNS],
    preview: "campaign",
    previewLabel:
      "Example of selected results: two facility rows are checked, which reveals the selection bar with 2 selected, Review selection and the Add to campaign button, then the result Added 2 with an Open call queue link.",
  },
  {
    n: 4,
    title: "4. Make the call",
    instruction: [
      "Choose a facility and press ",
      { b: "Call" },
      ". Use the opener beside the number. If you reach the main office, ask for the role shown.",
    ],
    links: [CALLS],
    preview: "call",
    previewLabel:
      "Example of the selected call: Ask for Packaging lead, a sample phone number with the orange Call button and a Copy number button, the route Facility switchboard, and under Say the opener to read aloud.",
  },
  {
    n: 5,
    title: "5. Keep the next step",
    instruction: [
      "Choose ",
      { b: "Log outcome" },
      ". If someone gives you a name and a time to call back, select ",
      { b: "Referral" },
      " and ",
      { b: "Add callback" },
      ", enter both, then choose ",
      { b: "Save & next" },
      ".",
    ],
    links: [CALLS],
    preview: "outcome",
    previewLabel:
      "Example of the Log outcome form: the outcome Referral is selected, revealing Ask for (name) and Role/title; Add callback is on, showing Date, Time and Time zone; the primary button reads Save & next.",
  },
  {
    n: 6,
    title: "6. Pick up the conversation",
    instruction: [
      "Open ",
      { b: "Calls" },
      " when the callback is due. The person’s name, who referred you, and your prior notes will be there. For a booked meeting, open its handoff for the territory rep.",
    ],
    links: [CALLS, HANDOFFS],
    preview: "callback",
    previewLabel:
      "Example of a due callback in Calls: the queue row reads Callback · 10:00 AM PT, and the selected call shows Callback due with the referred contact, who referred them and the prior note. Below, a booked meeting in Handoffs lists the facility, the meeting and its owner.",
  },
];

/** Instruction as DESIGN.md writes it (bold runs as **markdown**). Used by tests and plain-text exports. */
export function instructionMarkdown(parts: readonly CopyPart[]): string {
  return parts.map((p) => (typeof p === "string" ? p : `**${p.b}**`)).join("");
}

/** Instruction as plain text (no markup). */
export function instructionText(parts: readonly CopyPart[]): string {
  return parts.map((p) => (typeof p === "string" ? p : p.b)).join("");
}

/** Stable in-page anchor for a step, e.g. "step-1". */
export function stepAnchor(n: number): string {
  return `step-${n}`;
}
