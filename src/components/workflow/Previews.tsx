/**
 * One cropped illustration per Quick start step (decision 11, V20–V23): the control the step teaches, ringed, plus at
 * most one line of context. They are drawn as illustrations, not as the live screen: a dashed frame (global .illus),
 * unfilled buttons, a ringed target (.illus-target with the step number) and a bordered "Example" label, so they never
 * read as working controls next to the real "Open …" links. Labels are the shipping ones (vocabulary.ts and the
 * product's own builders), and the sample values are fictional (samples.ts).
 *
 *   1 Run first research batch (fresh) · or one reference row with the lead label ringed (reopen)
 *   2 one match row: name and city, the fit sentence, the route with whom to ask for, Evidence & details ringed
 *   3 one checked row and the selection bar "1 selected · Add to campaign" (ringed), then the dialog commit and the
 *     Open call queue result
 *   4 the number with Call (ringed) and Copy number, the routing line, the opener callout with "Once routed, ask:"
 *   5 the outcome buttons with Referral pressed, Add callback on, Save & next ringed
 *   6 the due-callback banner: time and zone, the person and who referred them, the prior note
 *
 * They are pictures, not controls: each frame is role="img" with a descriptive aria-label, its contents sit in an
 * `inert` subtree (no focus, no clicks, hidden from assistive tech), every button-like element also carries
 * tabIndex={-1}, and CSS disables pointer events. Keyboard users only reach the real "Open …" links.
 */
import type { ReactNode } from "react";
import { CalendarClock, ChevronDown, Copy, Info, ListPlus, Phone, Play, UserPlus, type LucideIcon } from "lucide-react";
import {
  EVIDENCE_AND_DETAILS,
  MATCHES_COLUMN,
  ONCE_ROUTED,
  OPEN_CALL_QUEUE,
  PACKING_UNCONFIRMED,
  SAY_THIS,
  createCampaignLabel,
  eligibleCountLabel,
  eligibleLabel,
  needReviewLabel,
  referredByLabel,
  selectedCountLabel,
} from "@/lib/client/vocabulary";
import { CALL_OUTCOMES, type CallOutcome } from "@/lib/types";
import { ICON } from "@/components/ui/icons";
import { SAMPLE, SAMPLE_QUESTION, SAMPLE_ROUTE_LINE, sampleOpener } from "./samples";
import type { PreviewId, ReopenPreviewData } from "./steps";
import s from "./workflow.module.css";

/* ------------------------------------------------------------------ */
/* Frame + tiny building blocks                                        */
/* ------------------------------------------------------------------ */

export function PreviewFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={s.frame} role="img" aria-label={label}>
      <span className={s.exampleTag} aria-hidden="true">
        <Info size={ICON} aria-hidden />
        Example
      </span>
      <div className={`illus ${s.canvas}`} inert>
        {children}
      </div>
    </div>
  );
}

/** The control the step teaches: a dashed ring with the step number (global .illus-target). */
function Target({ n, children }: { n?: number; children: ReactNode }) {
  return (
    <span className={`illus-target ${s.target}`} data-step={n ?? undefined} data-target="">
      {children}
    </span>
  );
}

/** A button drawn as an illustration (unfilled; the primary one in accent outline). Never a real control. */
function FakeButton({ icon: Icon, primary, children }: { icon?: LucideIcon; primary?: boolean; children: ReactNode }) {
  return (
    <span className={`btn btn-sm ${primary ? "btn-primary" : ""} ${s.fakeBtn}`} aria-hidden="true">
      {Icon ? <Icon size={ICON} aria-hidden /> : null}
      {children}
    </span>
  );
}

/** One reference row: company · brief cell · matches cell (the Research table's columns). */
function ReferenceRow({ brief, matches }: { brief: ReactNode; matches: ReactNode }) {
  return (
    <div className={s.refRow}>
      <span className={s.refHead}>
        <span>Reference company</span>
        <span>Company brief</span>
        <span>{MATCHES_COLUMN}</span>
      </span>
      <span className={s.refCells}>
        <span className={s.strongText}>{SAMPLE.referenceCompany}</span>
        {brief}
        {matches}
      </span>
    </div>
  );
}

/** A cell that opens something: the underlined label (one cue), with an optional line beneath. */
function LinkCell({ label, beneath }: { label: string; beneath?: string | null }) {
  return (
    <span className={s.cell}>
      <span className={s.fakeLink}>{label}</span>
      {beneath ? <span className={s.meta}>{beneath}</span> : null}
    </span>
  );
}

/** A cell that opens nothing yet ("Queued", "Setup needed"), with the small kept link beneath it, as on Research. */
function StateCell({ label, beneath }: { label: string; beneath?: string }) {
  return (
    <span className={s.cell}>
      <span>{label}</span>
      {beneath ? (
        <>
          <span className={s.meta}>Why</span>
          <span className={`${s.fakeLink} ${s.keptLink}`}>{beneath}</span>
        </>
      ) : null}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* 1 · Run the research (fresh workspace)                              */
/* ------------------------------------------------------------------ */

function ResearchPreview({ n }: PreviewProps) {
  return (
    <>
      <span>
        <Target n={n}>
          <FakeButton primary icon={Play}>
            Run first research batch
          </FakeButton>
        </Target>
      </span>
      <ReferenceRow brief={<StateCell label="Queued" />} matches={<StateCell label="Waiting on brief" />} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 1 · Reopen the research (batch already launched)                    */
/* ------------------------------------------------------------------ */

const REOPEN_DEFAULT: ReopenPreviewData = { brief: "Open brief", matches: eligibleLabel(SAMPLE.matchCount), briefOpens: true, matchesOpens: true, progress: null };

function ReopenPreview({ data = REOPEN_DEFAULT, n }: PreviewProps) {
  // The step names the matches cell when it opens something, else the brief: that cell is the ringed one.
  const leadMatches = data.matchesOpens || (!data.briefOpens && !!data.matchesBeneath);
  const brief = data.briefOpens ? <LinkCell label={data.brief} /> : <StateCell label={data.brief} beneath={data.briefBeneath} />;
  const matches = data.matchesOpens ? (
    <LinkCell label={data.matches} beneath={data === REOPEN_DEFAULT ? needReviewLabel(1) : null} />
  ) : (
    <StateCell label={data.matches} beneath={data.matchesBeneath} />
  );
  return (
    <>
      {data.progress ? <span className={s.contextLine}>{data.progress}</span> : null}
      <ReferenceRow brief={leadMatches ? brief : <Target n={n}>{brief}</Target>} matches={leadMatches ? <Target n={n}>{matches}</Target> : matches} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 2 · Check a match                                                   */
/* ------------------------------------------------------------------ */

function MatchPreview({ n, territoryName }: PreviewProps) {
  // The scope line as the match list writes it; the territory name stands alone as a value (lead answer G2).
  const scope = [SAMPLE.searchName, eligibleCountLabel(SAMPLE.matchCount), territoryName?.trim() || null].filter(Boolean).join(" · ");
  return (
    <>
      <span className={s.contextLine}>{scope}</span>
      <div className={s.matchRow}>
        <span className={s.stack}>
          <span className={s.strongText}>{SAMPLE.bakeryCompany}</span>
          <span className={s.meta}>{SAMPLE.bakeryCity}, CA</span>
        </span>
        <span className={s.stack}>
          <span>{SAMPLE.fit}</span>
          <span className={s.caveat}>{PACKING_UNCONFIRMED}</span>
        </span>
        <span className={s.stack}>
          <span className="tnum">{SAMPLE.phone}</span>
          <span className={s.meta}>Company line · Ask for {SAMPLE.askFor}</span>
        </span>
        <span>
          <Target n={n}>
            <span className={s.fakeTextButton}>
              {EVIDENCE_AND_DETAILS}
              <ChevronDown size={ICON} aria-hidden />
            </span>
          </Target>
        </span>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 3 · Build a call list                                               */
/* ------------------------------------------------------------------ */

function CampaignPreview({ n }: PreviewProps) {
  return (
    <>
      <div className={s.checkRow}>
        <input type="checkbox" className={s.checkbox} defaultChecked tabIndex={-1} aria-hidden="true" />
        <span>
          <span className={s.strongText}>{SAMPLE.bakeryCompany}</span> <span className={s.meta}>· {SAMPLE.bakeryCity}, CA</span>
        </span>
      </div>
      <div className={s.selectBar}>
        <span className={s.selCount}>
          {selectedCountLabel(1)}
          <ChevronDown size={ICON} aria-hidden />
        </span>
        <Target n={n}>
          <FakeButton primary icon={ListPlus}>
            Add to campaign
          </FakeButton>
        </Target>
      </div>
      <div className={s.dialogCrop}>
        <span className={s.dialogLine}>
          <FakeButton>{createCampaignLabel(1)}</FakeButton>
          <span aria-hidden="true">→</span>
          <span className={s.fakeLink}>{OPEN_CALL_QUEUE}</span>
        </span>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 4 · Make the call                                                   */
/* ------------------------------------------------------------------ */

function CallPreview({ n, sdrName }: PreviewProps) {
  return (
    <>
      <span className={s.phoneLine}>
        <span className={s.phone}>{SAMPLE.phone}</span>
        <Target n={n}>
          <FakeButton primary icon={Phone}>
            Call
          </FakeButton>
        </Target>
        <FakeButton icon={Copy}>Copy number</FakeButton>
      </span>
      <span className={s.meta}>{SAMPLE_ROUTE_LINE}</span>
      <span className={s.sayBox}>
        <span>
          <span className={s.sayLabel}>{SAY_THIS}:</span> {sampleOpener(sdrName)}
        </span>
        <span>
          <span className={s.sayLabel}>{ONCE_ROUTED}</span> {SAMPLE_QUESTION}
        </span>
      </span>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 5 · Keep the next step                                              */
/* ------------------------------------------------------------------ */

/** The outcomes drawn around the pressed one (the full form has nine). */
const SHOWN: CallOutcome[] = ["gatekeeper", "referral", "callback_agreed"];

function OutcomePreview({ n }: PreviewProps) {
  return (
    <>
      <span className={s.contextLine}>Log outcome</span>
      <span className={s.segment}>
        {CALL_OUTCOMES.filter((o) => SHOWN.includes(o.value)).map((o) => (
          <button key={o.value} type="button" tabIndex={-1} aria-pressed={o.value === "referral"}>
            {o.label}
          </button>
        ))}
      </span>
      <span className={s.dialogLine}>
        <button type="button" className={s.toggle} tabIndex={-1} aria-pressed="true">
          <CalendarClock size={ICON} aria-hidden />
          Add callback
        </button>
        <Target n={n}>
          <FakeButton primary>Save &amp; next</FakeButton>
        </Target>
      </span>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 6 · Pick up the conversation                                        */
/* ------------------------------------------------------------------ */

function CallbackPreview({ n }: PreviewProps) {
  return (
    <Target n={n}>
      <span className={s.banner}>
        <span className={s.bannerTitle}>
          <CalendarClock size={ICON} aria-hidden />
          {SAMPLE.callbackDue}
        </span>
        <span className={s.meta}>
          <UserPlus size={ICON} aria-hidden /> {SAMPLE.referredName} · {SAMPLE.referredRole} · {referredByLabel(SAMPLE.referrer, SAMPLE.referredOn)}
        </span>
        <span className={s.priorNote}>{SAMPLE.priorNote}</span>
      </span>
    </Target>
  );
}

interface PreviewProps {
  data?: ReopenPreviewData;
  /** The step number shown on the ringed target. */
  n?: number;
  /** The configured rep name (SDR_NAME) for the sample opener; absent → a labeled example name. */
  sdrName?: string | null;
  /** The active territory name for the match illustration's scope line; absent → left out. */
  territoryName?: string | null;
}

const PREVIEWS: Record<PreviewId, (p: PreviewProps) => ReactNode> = {
  research: ResearchPreview,
  reopen: ReopenPreview,
  match: MatchPreview,
  campaign: CampaignPreview,
  call: CallPreview,
  outcome: OutcomePreview,
  callback: CallbackPreview,
};

export function StepPreview({ id, label, data, n, sdrName, territoryName }: { id: PreviewId; label: string } & PreviewProps) {
  const Body = PREVIEWS[id];
  return (
    <PreviewFrame label={label}>
      <Body data={data} n={n} sdrName={sdrName} territoryName={territoryName} />
    </PreviewFrame>
  );
}
