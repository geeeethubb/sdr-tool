"use client";
/**
 * Calls start (docs/pilot/IMPLEMENTATION_PLAN.md decision 4, UC1/UC2/UC7): one left-aligned empty state with one
 * filled action derived from data (callsStartModel in ./start.ts). Shared by empty Calls, an empty or finished
 * campaign and empty Campaigns. Presentational only: the caller fetches /api/calls/start and /api/campaigns.
 * Every action is a link (or Show all); opening one never adds a facility or dials anyone.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import type { CallsStartSource } from "@/lib/api-types";
import { EmptyState, ProvenanceBadge } from "@/components/ui";
import { OTHER_SAVED_LISTS, alsoAboveLabel, eligibleCountLabel, matchActionHref } from "@/lib/client/vocabulary";
import type { CallsStartModel, StartLink } from "./start";
import s from "./calls.module.css";

export interface CallsStartProps {
  model: CallsStartModel;
  /** Clears the chip filter (Show all). */
  onShowAll?: () => void;
  /** Where source links lead back to ("calls" adds ?from=calls). */
  from?: "calls" | null;
  /** Extra content under the composition (empty Campaigns: the Create an empty campaign disclosure). */
  children?: ReactNode;
  headingLevel?: 2 | 3;
}

export function CallsStart({ model, onShowAll, from = "calls", children, headingLevel = 2 }: CallsStartProps) {
  const p = model.primary;
  let primary: ReactNode = null;
  if (p && "showAll" in p && p.showAll) {
    primary = onShowAll ? (
      <button type="button" className="btn btn-primary" data-action={p.action ?? "show-all"} onClick={onShowAll}>
        {p.label}
      </button>
    ) : null;
  } else if (p && "href" in p) {
    primary = (
      <Link href={p.href} className="btn btn-primary" data-action={p.action} data-campaign-id={p.campaignId}>
        {p.label}
      </Link>
    );
  } else if (model.campaignLinks.length) {
    // Call another campaign: the campaign with the most to call is the one filled action; the others sit beside it.
    primary = (
      <>
        {model.campaignLead ? <span className={s.startLead}>{model.campaignLead}</span> : null}
        {model.campaignLinks.map((l, i) => (
          <Link key={l.href} href={l.href} className={i === 0 ? "btn btn-primary" : "btn"} data-action={l.action} data-campaign-id={l.campaignId}>
            {l.label}
          </Link>
        ))}
      </>
    );
  }

  const src = model.primarySource;
  const action = (
    <>
      {primary}
      {src && model.state === "eligible_research" ? (
        <span className="meta" data-field="calls-start-source" data-search-id={src.searchId}>
          <ProvenanceBadge provenance={src.provenance} date={src.executedAt} demo={src.isDemo} />
        </span>
      ) : null}
    </>
  );

  const secondaryLinks = model.secondary;
  const hasSecondary = model.otherSources.length > 0 || secondaryLinks.length > 0;
  const secondary = hasSecondary ? (
    <>
      {model.otherSources.length ? (
        <div className={s.startSources}>
          <p className={s.startSourcesTitle}>{OTHER_SAVED_LISTS}</p>
          <ul className={s.startSourceList}>
            {model.otherSources.map((o) => (
              <SourceLine key={o.searchId} source={o} from={from} />
            ))}
          </ul>
        </div>
      ) : null}
      {secondaryLinks.map((l) => (
        <SecondaryLink key={`${l.action}-${l.href}-${l.label}`} link={l} onShowAll={onShowAll} />
      ))}
    </>
  ) : null;

  return (
    <div data-field="calls-start" className={s.start}>
      <EmptyState title={model.title} state={model.state} action={primary || src ? action : undefined} secondary={secondary} headingLevel={headingLevel}>
        {model.sentence}
      </EmptyState>
      {children}
    </div>
  );
}

/** "{name} · <provenance> · 3 eligible · 1 also in the list above" — the name links to the list. */
export function SourceLine({ source, from = "calls" }: { source: CallsStartSource; from?: "calls" | null }) {
  return (
    <li data-field="calls-start-source" data-search-id={source.searchId}>
      <Link href={matchActionHref(source.searchId, "matches", from === "calls" ? "calls" : undefined)}>{source.name}</Link>
      <span className={s.startSep} aria-hidden>
        ·
      </span>
      <ProvenanceBadge provenance={source.provenance} date={source.executedAt} demo={source.isDemo} />
      <span className={s.startSep} aria-hidden>
        ·
      </span>
      <span className="tnum">{eligibleCountLabel(source.eligibleCount)}</span>
      {source.overlapCount > 0 ? (
        <>
          <span className={s.startSep} aria-hidden>
            ·
          </span>
          <span className="tnum">{alsoAboveLabel(source.overlapCount)}</span>
        </>
      ) : null}
    </li>
  );
}

function SecondaryLink({ link, onShowAll }: { link: StartLink; onShowAll?: () => void }) {
  if (link.action === "show-all") {
    return onShowAll ? (
      <button type="button" className="text-button" data-action="show-all" onClick={onShowAll}>
        {link.label}
      </button>
    ) : null;
  }
  return (
    <Link href={link.href} data-action={link.action} data-campaign-id={link.campaignId}>
      {link.label}
    </Link>
  );
}
