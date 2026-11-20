/**
 * Workflow tab content. Step titles and instructions are the literal copy from DESIGN.md
 * ("Workflow tab · ready-to-use copy"); tests/workflow-copy.test.ts compares them with the table verbatim. One short
 * instruction per step (decision 11); bold runs are the names of visible controls and render as <strong>; every one is a
 * guide control (guide.ts quickStartControl, tests/workflow-guide.test.ts). Step 1 adapts to a workspace whose batch has
 * already run (researchState.ts); the copy here is the fresh workspace.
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
  /** A short aside under the links (step 1: why saved research is shown while live research needs setup). */
  note?: string;
}

const RESEARCH: WorkflowLink = { href: "/research", label: "Open Research" };
const CAMPAIGNS: WorkflowLink = { href: "/campaigns", label: "Open Campaigns" };
const CALLS: WorkflowLink = { href: "/calls", label: "Open Calls" };
const HANDOFFS: WorkflowLink = { href: "/handoffs", label: "Open Handoffs" };

export const WORKFLOW_STEPS: readonly WorkflowStep[] = [
  {
    n: 1,
    title: "1. Run the research",
    instruction: ["Open ", { b: "Research" }, " and choose ", { b: "Run first research batch" }, "."],
    links: [RESEARCH],
    preview: "research",
    previewLabel:
      "Example of the Research screen, cropped to the Run first research batch button, which is ringed, with one reference company row beneath it.",
  },
  {
    n: 2,
    title: "2. Check a match",
    instruction: ["Open a match list and read each row’s reason, route and role; ", { b: "Evidence & details" }, " shows the source."],
    links: [RESEARCH],
    preview: "match",
    previewLabel:
      "Example of one match row: the facility name and city, one sentence on why it fits with its year, the route with the role to ask for, and the ringed Evidence & details button.",
  },
  {
    n: 3,
    title: "3. Build a call list",
    instruction: ["Tick the facilities you want, then choose ", { b: "Add to campaign" }, "."],
    links: [RESEARCH, CAMPAIGNS],
    preview: "campaign",
    previewLabel:
      "Example of a selection: one facility row with its checkbox ticked, and below it the selection bar reading 1 selected with the ringed Add to campaign button. In the dialog that opens, the button reads Create campaign with 1 facility, then the result offers Open call queue.",
  },
  {
    n: 4,
    title: "4. Make the call",
    instruction: ["Choose a facility, press ", { b: "Call" }, " and read the opener."],
    links: [CALLS],
    preview: "call",
    previewLabel:
      "Example of the selected call: a sample phone number with the ringed Call button and Copy number, the routing line saying whom to ask for, and the opener to read aloud with the question to ask once routed.",
  },
  {
    n: 5,
    title: "5. Keep the next step",
    instruction: ["Choose ", { b: "Log outcome" }, "; add ", { b: "Referral" }, " or ", { b: "Add callback" }, " if you agreed one, then ", { b: "Save & next" }, "."],
    links: [CALLS],
    preview: "outcome",
    previewLabel: "Example of the Log outcome form, cropped to the Referral outcome pressed, Add callback turned on, and the ringed Save & next button.",
  },
  {
    n: 6,
    title: "6. Pick up the conversation",
    instruction: ["When a callback is due, open ", { b: "Calls" }, ": the person, who referred you and your note are there."],
    links: [CALLS, HANDOFFS],
    preview: "callback",
    previewLabel:
      "Example of a due callback in Calls: the banner Callback due · 10:00 AM PT, then the referred person with who referred them, and the prior note.",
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
