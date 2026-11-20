/**
 * The Quick start: six steps in one column. Each step = number + title, the literal DESIGN.md instruction (control
 * names in bold; step 1 follows the workspace, see researchState.ts), real "Open <screen>" links, and a small inert
 * cropped illustration of what to click. Server-renderable (no client state); nothing here opens on its own — the rep
 * chooses when to visit this tab.
 */
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ICON } from "@/components/ui/icons";
import { StepPreview } from "./Previews";
import { WORKFLOW_STEPS, stepAnchor, type CopyPart, type WorkflowStep } from "./steps";
import s from "./workflow.module.css";

function Instruction({ parts }: { parts: readonly CopyPart[] }) {
  return (
    <p className={s.instruction}>
      {parts.map((p, i) => (typeof p === "string" ? <span key={i}>{p}</span> : <strong key={i}>{p.b}</strong>))}
    </p>
  );
}

/** Split "1. Run the research" into its number and words so the number can be set as a tabular figure. */
function splitTitle(title: string): { num: string; words: string } {
  const m = title.match(/^(\d+\.)\s+(.*)$/);
  return m ? { num: m[1], words: m[2] } : { num: "", words: title };
}

function Step({ step, level, sdrName, territoryName }: { step: WorkflowStep; level: 2 | 3; sdrName?: string | null; territoryName?: string | null }) {
  const anchor = stepAnchor(step.n);
  const { num, words } = splitTitle(step.title);
  const H = level === 3 ? "h3" : "h2";
  return (
    <li className={s.step} id={anchor} aria-labelledby={`${anchor}-title`}>
      <div className={s.text}>
        <H className={s.title} id={`${anchor}-title`}>
          {num ? <span className={s.num}>{num} </span> : null}
          {words}
        </H>
        <Instruction parts={step.instruction} />
        <div className={s.links}>
          {step.links.map((l) => (
            // Several steps link to the same screen; the step title tells screen-reader users which one this is.
            <Link key={l.href} href={l.href} className="btn btn-sm" aria-describedby={`${anchor}-title`}>
              {l.label}
              <ArrowRight size={ICON} aria-hidden />
            </Link>
          ))}
        </div>
        {step.note ? <p className={s.note}>{step.note}</p> : null}
      </div>
      <StepPreview id={step.preview} label={step.previewLabel} data={step.previewData} n={step.n} sdrName={sdrName} territoryName={territoryName} />
    </li>
  );
}

/**
 * `headingLevel` 3 when the steps sit under a "Quick start" heading on the Workflow page (default 2). `sdrName` is the
 * configured rep name (SDR_NAME) for the sample opener (without it the illustration uses a labeled example name);
 * `territoryName` names the territory on the match illustration's scope line (left out when unknown).
 */
export function WorkflowSteps({
  steps = WORKFLOW_STEPS,
  headingLevel = 2,
  sdrName = null,
  territoryName = null,
}: {
  steps?: readonly WorkflowStep[];
  headingLevel?: 2 | 3;
  sdrName?: string | null;
  territoryName?: string | null;
}) {
  return (
    <ol className={s.steps}>
      {steps.map((step) => (
        <Step key={step.n} step={step} level={headingLevel} sdrName={sdrName} territoryName={territoryName} />
      ))}
    </ol>
  );
}
