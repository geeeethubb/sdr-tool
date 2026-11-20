/**
 * Small illustrations of the real controls, one per Quick start step. They reuse the app's own control styles
 * (.btn .btn-primary .pill .chip .seg .input .label) and icons, and follow the shipping screens' order and labels:
 * Reference companies (Open brief · View N matches), match rows (facility → why it fits → route, then Details),
 * the selection bar with its add result, the selected call (Ask for, number, Call / Copy number, route, Say), the
 * Log outcome form, and a due callback with its handoff.
 *
 * They are pictures, not controls: each frame is role="img" with a descriptive aria-label, its contents sit in an
 * `inert` subtree (no focus, no clicks, hidden from assistive tech), every button-like element also carries
 * tabIndex={-1}, and CSS disables pointer events. Keyboard users only reach the real "Open …" links. All values
 * are fictional (see samples.ts) and every frame is tagged "Example".
 */
import type { ReactNode } from "react";
import {
  Archive,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FilePen,
  FileText,
  Info,
  KeyRound,
  Link2,
  ListChecks,
  ListPlus,
  Phone,
  Play,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { CALL_OUTCOMES, type CallOutcome } from "@/lib/types";
import { SAMPLE, SAMPLE_OPENER } from "./samples";
import type { PreviewId, ReopenPreviewData } from "./steps";
import s from "./workflow.module.css";

/* ------------------------------------------------------------------ */
/* Frame + tiny building blocks                                        */
/* ------------------------------------------------------------------ */

export function PreviewFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={s.frame} role="img" aria-label={label}>
      <span className={s.exampleTag} aria-hidden="true">
        Example
      </span>
      <div className={s.canvas} inert>
        {children}
      </div>
    </div>
  );
}

/** Looks exactly like a .btn but is a non-interactive span. */
function FakeButton({
  icon: Icon,
  primary,
  ghost,
  small,
  large,
  block,
  children,
}: {
  icon?: LucideIcon;
  primary?: boolean;
  ghost?: boolean;
  small?: boolean;
  large?: boolean;
  block?: boolean;
  children: ReactNode;
}) {
  const cls = ["btn", primary ? "btn-primary" : "", ghost ? "btn-ghost" : "", small ? "btn-sm" : "", large ? "btn-lg" : "", block ? "btn-block" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={cls} aria-hidden="true">
      {Icon ? <Icon size={small ? 15 : 16} aria-hidden /> : null}
      {children}
    </span>
  );
}

/** A Research cell that opens a finished result: icon + underlined action + chevron, then its counts. */
function ActionCell({ icon: Icon, label, meta }: { icon: LucideIcon; label: string; meta?: string | null }) {
  return (
    <span className={s.cellStack}>
      <span className={`${s.state} ${s.stateAction}`}>
        <Icon size={17} aria-hidden className={s.toneOk} />
        <span className={s.actionText}>{label}</span>
        <ChevronRight size={15} aria-hidden className={s.chev} />
      </span>
      {meta ? <span className={s.cellMeta}>{meta}</span> : null}
    </span>
  );
}

/**
 * A Research cell that opens nothing yet: icon + short state ("Queued", "Setup needed"). Like BatchTable, a state
 * that keeps a result shows "Why" and the small kept link beneath it ("Saved brief · Nov 18, 2026").
 */
function StateCell({ label, beneath }: { label: string; beneath?: string }) {
  const setup = label === "Setup needed";
  const Icon = setup ? KeyRound : Clock;
  return (
    <span className={s.cellStack}>
      <span className={s.state}>
        <Icon size={17} aria-hidden className={setup ? s.toneWarn : s.toneNeutral} />
        <span>{label}</span>
        {setup ? <ChevronRight size={15} aria-hidden className={s.chev} /> : null}
      </span>
      {beneath ? (
        <>
          <span className={s.whyTag}>
            <Info size={13} aria-hidden />
            Why
          </span>
          <span className={s.keptLink}>
            <Archive size={13} aria-hidden />
            {beneath}
          </span>
        </>
      ) : null}
    </span>
  );
}

function FakeField({ label, value }: { label: string; value: string }) {
  return (
    <span className={s.field}>
      <span className="label">{label}</span>
      <span className={`input ${s.fakeInput}`}>{value}</span>
    </span>
  );
}

const viewMatches = `View ${SAMPLE.matchCount} matches`;
const eligible = `${SAMPLE.matchCount} eligible`;

/** The pale orange "Reference companies" section with one reference row. */
function ReferenceTable({ brief, matches }: { brief: ReactNode; matches: ReactNode }) {
  return (
    <div className={s.refBox}>
      <span className={s.refTitle}>Reference companies</span>
      <div className={`${s.miniRow} ${s.miniHead}`}>
        <span>Reference company</span>
        <span>Company brief</span>
        <span>East Bay matches</span>
      </div>
      <div className={s.miniRow}>
        <span className={s.company}>{SAMPLE.referenceCompany}</span>
        {brief}
        {matches}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 1 · Research batch (fresh workspace)                                */
/* ------------------------------------------------------------------ */

function ResearchPreview() {
  return (
    <>
      <div>
        <FakeButton primary large icon={Play}>
          Run first research batch
        </FakeButton>
      </div>
      <ReferenceTable brief={<ActionCell icon={FileText} label="Open brief" />} matches={<ActionCell icon={ListChecks} label={viewMatches} meta={eligible} />} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 1 · Reopen the research (batch already launched)                    */
/* ------------------------------------------------------------------ */

const REOPEN_DEFAULT: ReopenPreviewData = { brief: "Open brief", matches: viewMatches, briefOpens: true, matchesOpens: true, progress: null };

function ReopenPreview({ data = REOPEN_DEFAULT }: { data?: ReopenPreviewData }) {
  return (
    <>
      {data.progress ? <span className={s.progressLine}>{data.progress}</span> : null}
      <ReferenceTable
        brief={data.briefOpens ? <ActionCell icon={FileText} label={data.brief} /> : <StateCell label={data.brief} beneath={data.briefBeneath} />}
        matches={data.matchesOpens ? <ActionCell icon={ListChecks} label={data.matches} /> : <StateCell label={data.matches} beneath={data.matchesBeneath} />}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 2 · Check a match                                                   */
/* ------------------------------------------------------------------ */

function MatchPreview() {
  return (
    <>
      <div className={s.cellBox}>
        <span className={s.cellLabel}>East Bay matches</span>
        <ActionCell icon={ListChecks} label={viewMatches} />
      </div>
      <div className={s.matchCard}>
        <div className={s.matchLine}>
          <input type="checkbox" className={s.checkbox} tabIndex={-1} aria-hidden="true" />
          <span className={s.matchCell}>
            <span className={s.facName}>{SAMPLE.matchCompany}</span>
            <span className={s.rowPlace}>
              {SAMPLE.matchCity}, CA · {SAMPLE.territory}
            </span>
          </span>
          <span className={s.matchCell}>
            <span className={s.why}>
              <strong className={s.workflow}>{SAMPLE.sharedWorkflow}</strong> — {SAMPLE.matchReason}
            </span>
            <span className={s.kindTag}>Workflow comparison</span>
          </span>
          <span className={s.matchCell}>
            <span className={s.routeType}>{SAMPLE.routeType}</span>
            <span className={s.phoneSmall}>{SAMPLE.phone}</span>
            <span className={s.ask}>
              <span>
                Ask for: <strong>{SAMPLE.askFor}</strong>
              </span>
            </span>
          </span>
          <span className={s.detailsCell}>
            <FakeButton ghost small icon={ChevronDown}>
              Details
            </FakeButton>
          </span>
        </div>
        <div className={s.detailsBox}>
          <span className={s.detailLabel}>What happens there</span>
          <span className={s.rowSub}>{SAMPLE.whatHappens}</span>
          <span className="chip">
            <Link2 size={14} aria-hidden />
            {SAMPLE.sourceDomain} · {SAMPLE.sourceDates}
          </span>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 3 · Build a call list                                               */
/* ------------------------------------------------------------------ */

const CAMPAIGN_ROWS: { name: string; city: string; workflow: string; checked: boolean }[] = [
  { name: SAMPLE.matchCompany, city: SAMPLE.matchCity, workflow: SAMPLE.sharedWorkflow, checked: true },
  { name: SAMPLE.bakeryCompany, city: SAMPLE.bakeryCity, workflow: "Bagged loaves into wholesale cases", checked: true },
  { name: SAMPLE.roasteryCompany, city: SAMPLE.roasteryCity, workflow: "Coffee bags into shipping cases", checked: false },
];

function CampaignPreview() {
  const picked = CAMPAIGN_ROWS.filter((r) => r.checked);
  return (
    <>
      <ul className={`rows ${s.rows}`}>
        {CAMPAIGN_ROWS.map((r) => (
          <li key={r.name} className={`row ${s.checkRow}`}>
            <input type="checkbox" className={s.checkbox} defaultChecked={r.checked} tabIndex={-1} aria-hidden="true" />
            <span className={s.checkText}>
              <span className={s.rowTop}>
                <span className={s.facName}>{r.name}</span>
                <span className={s.rowPlace}>{r.city}</span>
              </span>
              <span className={s.rowSub}>{r.workflow}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className={s.selectBar}>
        <span className={s.selectLine}>
          <span className={s.selCount}>{picked.length} selected</span>
          <FakeButton ghost small>
            Review selection
          </FakeButton>
          <FakeButton primary icon={ListPlus}>
            Add to campaign
          </FakeButton>
        </span>
        <span className={s.rowSub}>
          Add to campaign adds {picked.length} facilities: {picked.map((r) => r.name).join(" and ")}.
        </span>
        <span className={s.addResult}>
          <span>
            Added {picked.length} to {SAMPLE.campaignName}
          </span>
          <span className={s.fakeLink}>Open call queue</span>
        </span>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 4 · Make the call                                                   */
/* ------------------------------------------------------------------ */

function CallPreview() {
  return (
    <div className={s.card}>
      <span className={s.rowTop}>
        <span className={s.rowName}>{SAMPLE.bakeryCompany}</span>
        <span className={s.rowPlace}>
          {SAMPLE.bakeryCity}, CA · {SAMPLE.territory}
        </span>
      </span>
      <span className={s.callField}>
        <span className={s.callLabel}>Ask for</span>
        <span className={s.strongText}>{SAMPLE.targetRole}</span>
      </span>
      <span className={s.phoneLine}>
        <span className={`phone ${s.phone}`}>{SAMPLE.phone}</span>
        <span className={s.actions}>
          <FakeButton primary icon={Phone}>
            Call
          </FakeButton>
          <FakeButton icon={Copy}>Copy number</FakeButton>
        </span>
      </span>
      <span className={s.phoneLine}>
        <span className="pill pill-outline">
          <Phone size={13} aria-hidden />
          {SAMPLE.routeType}
        </span>
        <span className={s.rowSub}>{SAMPLE.routeBasis}</span>
      </span>
      <span className={s.callField}>
        <span className={s.callLabel}>Say</span>
        <span className={s.sayTabs}>
          <button type="button" tabIndex={-1} aria-pressed="true">
            Opener
          </button>
          <button type="button" tabIndex={-1} aria-pressed="false">
            Follow-ups
          </button>
          <button type="button" tabIndex={-1} aria-pressed="false">
            Voicemail
          </button>
        </span>
      </span>
      <p className={`quote ${s.opener}`}>{SAMPLE_OPENER}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 5 · Keep the next step                                              */
/* ------------------------------------------------------------------ */

const PRESSED: CallOutcome = "referral";

function OutcomePreview() {
  return (
    <div className={s.card}>
      <span className={s.formTitle}>Log outcome</span>
      <span className="seg">
        {CALL_OUTCOMES.map((o) => (
          <button key={o.value} type="button" tabIndex={-1} aria-pressed={o.value === PRESSED}>
            {o.label}
          </button>
        ))}
      </span>
      <span>
        <button type="button" className="btn btn-sm" tabIndex={-1} aria-pressed="true">
          <CalendarClock size={14} aria-hidden />
          Add callback
        </button>
      </span>
      <span className={s.sectionHead}>
        <UserPlus size={14} aria-hidden /> Referral
      </span>
      <span className={s.fields2}>
        <FakeField label="Ask for (name)" value={SAMPLE.referredName} />
        <FakeField label="Role/title" value={SAMPLE.referredRole} />
      </span>
      <span className={s.sectionHead}>
        <CalendarClock size={14} aria-hidden /> Callback
      </span>
      <span className={s.fields3}>
        <FakeField label="Date" value={SAMPLE.callbackDay} />
        <FakeField label="Time" value={SAMPLE.callbackTime} />
        <FakeField label="Time zone" value={SAMPLE.callbackZone} />
      </span>
      <span className={s.saveLine}>
        <FakeButton ghost>Cancel</FakeButton>
        <FakeButton primary>Save &amp; next</FakeButton>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 6 · Pick up the conversation                                        */
/* ------------------------------------------------------------------ */

function CallbackPreview() {
  return (
    <>
      <ul className={`rows ${s.rows}`}>
        <li className={`row ${s.queueRow}`} aria-current="true">
          <span className={s.rowTop}>
            <span className={s.rowName}>{SAMPLE.matchCompany}</span>
            <span className={s.rowPlace}>{SAMPLE.matchCity}</span>
          </span>
          <span className={s.metaLine}>
            <Clock size={14} aria-hidden />
            <span>{SAMPLE.callbackReason}</span>
          </span>
        </li>
      </ul>
      <div className={s.banner}>
        <span className={s.bannerTitle}>
          <CalendarClock size={15} aria-hidden />
          Callback due · {SAMPLE.callbackTime} PT
        </span>
        <span className={s.metaLine}>
          <span>
            Ask for <strong>{SAMPLE.referredName}</strong> · {SAMPLE.referredRole}
          </span>
        </span>
        <span className={s.metaLine}>
          <UserPlus size={14} aria-hidden />
          <span>Referred by {SAMPLE.referrer}</span>
        </span>
        <span className={`quote ${s.priorNote}`}>{SAMPLE.priorNote}</span>
      </div>
      <div className={s.handoffBox}>
        <span className={s.refTitle}>Handoffs</span>
        <span className={s.handoffRow}>
          <span className={s.facName}>{SAMPLE.bakeryCompany}</span>
          <span className={s.rowSub}>Meeting {SAMPLE.meeting}</span>
          <span className={s.rowSub}>Owner: {SAMPLE.territoryRep}</span>
          <span className="pill pill-warn">
            <FilePen size={12} aria-hidden />
            Draft
          </span>
        </span>
      </div>
    </>
  );
}

const PREVIEWS: Record<PreviewId, (p: { data?: ReopenPreviewData }) => ReactNode> = {
  research: ResearchPreview,
  reopen: ReopenPreview,
  match: MatchPreview,
  campaign: CampaignPreview,
  call: CallPreview,
  outcome: OutcomePreview,
  callback: CallbackPreview,
};

export function StepPreview({ id, label, data }: { id: PreviewId; label: string; data?: ReopenPreviewData }) {
  const Body = PREVIEWS[id];
  return (
    <PreviewFrame label={label}>
      <Body data={data} />
    </PreviewFrame>
  );
}
