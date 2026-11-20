/**
 * The Workflow tab: the illustrated Quick start (six steps; step 1 follows the workspace) as a compact overview, then
 * the SDR operating guide (eight linkable chapters). Presentational: src/app/workflow/page.tsx reads the workspace,
 * the configured rep and territory names and the validated ?from on the server and passes them in.
 */
import { OperatingGuide, PageBackLink, type GuideBack } from "./OperatingGuide";
import { FRESH_STATE, quickStartSteps, type ResearchState } from "./researchState";
import { WorkflowSteps } from "./WorkflowSteps";
import s from "./workflow.module.css";

export function WorkflowPage({
  research = FRESH_STATE,
  back = null,
  sdrName = null,
  territoryName = null,
}: {
  research?: ResearchState;
  back?: GuideBack | null;
  sdrName?: string | null;
  territoryName?: string | null;
}) {
  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Workflow</h1>
      </div>
      <PageBackLink back={back} />
      <nav aria-label="On this page" className={s.pageNav}>
        <a href="#quick-start">Quick start</a>
        <a href="#operating-guide">SDR operating guide</a>
      </nav>
      <section id="quick-start" className={s.quickStart} aria-labelledby="quick-start-h" data-research-phase={research.phase}>
        <h2 id="quick-start-h" className={s.guideTitle}>
          Quick start
        </h2>
        <WorkflowSteps steps={quickStartSteps(research)} headingLevel={3} sdrName={sdrName} territoryName={territoryName} />
      </section>
      <OperatingGuide fresh={research.phase === "fresh"} back={back} />
    </main>
  );
}
