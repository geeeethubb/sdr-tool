"use client";
/**
 * The shared call-prep block (docs/pilot/IMPLEMENTATION_PLAN.md UB3, UB4, UB7, decision 6). It renders a
 * CallPrepView verbatim: the facility page, a local-target brief and a reference brief's "Contact the reference
 * company" all show the same strings as Calls, built once on the server (buildCallPrep). Nothing here writes an opener
 * or a question.
 *
 * Order: a restriction (do not contact, Formic customer, held for review) → the fact (brief only; the facility page
 * leads its header with it) → the number, route type and the clock where it rings → the routing instruction right
 * under it → caveats in words → the opener callout (the one --ref-bg surface: reception line, "Once routed, ask:" and
 * the question on its own line, its packing caveat) or "Verify first" for an unresolved site (only the greeting and a
 * pointer when the page's identity banner already asks the question) → what the caller adds
 * (Confirm on the call, the Site line) → Scripts (follow-ups, voicemail) closed, behind a chevron disclosure. The block
 * itself is a white surface.
 */
import type { ReactNode } from "react";
import { AlertTriangle, PhoneOff, ShieldBan } from "lucide-react";
import type { CallPrepView } from "@/lib/api-types";
import { ASK_FOR, ASK_IDENTITY_QUESTION_ABOVE, NEEDS_A_NUMBER, ONCE_ROUTED, ROUTE_TYPE_HELP, ROUTE_TYPE_LABEL, SAY_THIS, SCRIPTS, VERIFY_FIRST } from "@/lib/client/vocabulary";
import { localClock } from "@/lib/client/format";
import { Uncertain } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { clockLabel, openerWithoutQuestion } from "./facilityModel";
import c from "./callPrep.module.css";

export interface CallPrepBlockProps {
  prep: CallPrepView;
  /** The supported fact with its attribution, shown first (local-target brief). The facility page leads its header with it. */
  fact?: ReactNode;
  /** Rows after the opener (Confirm on the call, the Site line). */
  children?: ReactNode;
  /** Clock for the local time; tests pin it. */
  now?: Date;
  /** Heading level of the opener label ("Say this" / "Verify first"). */
  headingLevel?: 3 | 4;
  /**
   * The page already states the identity question (the facility's "Verify facility identity" banner, at this anchor).
   * "Verify first" then keeps only the greeting and refers to that question, so the sentence appears once.
   */
  verifyQuestionAt?: string | null;
}

/** A caveat that only repeats what the number line already says (the route type) is not shown twice. */
function caveatsToShow(prep: CallPrepView): string[] {
  const typeLabel = prep.route ? ROUTE_TYPE_LABEL[prep.route.routeType] : null;
  const seen = new Set<string>();
  return prep.caveats.filter((x) => {
    const t = x.trim();
    if (!t || seen.has(t.toLowerCase())) return false;
    seen.add(t.toLowerCase());
    if (typeLabel && t.toLowerCase() === typeLabel.toLowerCase()) return false;
    // The packing caveat sits with the question it qualifies.
    if (prep.questionCaveat && t === prep.questionCaveat && prep.question) return false;
    return true;
  });
}

export function CallPrepBlock({ prep, fact, children, now, headingLevel = 3, verifyQuestionAt }: CallPrepBlockProps) {
  const route = prep.route;
  const restriction = prep.restriction && prep.restriction.kind !== "needs_number" ? prep.restriction : null;
  const needsNumber = !route?.phoneDisplay || prep.restriction?.kind === "needs_number";
  const caveats = caveatsToShow(prep);
  const H = headingLevel === 4 ? "h4" : "h3";
  const greeting = verifyQuestionAt && prep.verifyQuestion ? openerWithoutQuestion(prep.opener, prep.verifyQuestion) : null;
  const RestrictionIcon = restriction?.kind === "dnc" ? ShieldBan : AlertTriangle;
  return (
    <div className={c.block} data-field="call-prep">
      {restriction ? (
        <p className={c.restriction} data-prep="restriction" data-kind={restriction.kind}>
          <RestrictionIcon size={ICON} aria-hidden />
          <span>{restriction.text}</span>
        </p>
      ) : null}

      {fact ? (
        <div className={c.fact} data-prep="fact">
          {fact}
        </div>
      ) : null}

      {/* The route: number group, the routing instruction right under it, then its caveats and dates. */}
      <div className={c.route} data-prep="route">
        <div className={c.numberGroup} data-prep="number" id="prep-number">
          {needsNumber ? (
            <span className={c.needsNumber} data-field="needs-number">
              <PhoneOff size={ICON} aria-hidden />
              {NEEDS_A_NUMBER}
              {prep.askFor ? (
                <span className={c.askFor}>
                  {" "}
                  · {ASK_FOR} {prep.askFor.text}
                </span>
              ) : null}
            </span>
          ) : (
            <span className={c.phone}>{route!.phoneDisplay}</span>
          )}
          {route ? (
            <span className={c.routeType} title={ROUTE_TYPE_HELP[route.routeType]}>
              {ROUTE_TYPE_LABEL[route.routeType]}
            </span>
          ) : null}
          {route?.timeZone ? (
            <span className={`${c.clock} tnum`} data-field={route.timeScope === "route" ? "local-time" : "site-time"}>
              {clockLabel({
                scope: route.timeScope === "route" ? "route" : "site",
              })}{" "}
              {localClock(route.timeZone, now)}
            </span>
          ) : null}
        </div>
        {prep.routingInstruction ? (
          <p className={c.routeLine} data-prep="route-line">
            {prep.routingInstruction}
          </p>
        ) : null}
        {caveats.length || route?.dates ? (
          <p className={c.meta}>
            {caveats.map((x) => (
              <span key={x} data-prep="caveat" data-field={/^Number dated /.test(x) ? "route-age" : undefined}>
                <Uncertain>{x}</Uncertain>
              </span>
            ))}
            {route?.dates ? <span className="tnum">{route.dates}</span> : null}
          </p>
        ) : null}
      </div>

      {!prep.siteVerified ? (
        <div className={`say ${c.say}`} data-prep="say" data-field="verify-identity" id="say-this">
          <H className={c.sayLabel}>{VERIFY_FIRST}</H>
          {verifyQuestionAt && prep.verifyQuestion ? (
            <>
              {greeting ? <p>{greeting}</p> : null}
              <p data-field="verify-question-ref">
                <a href={`#${verifyQuestionAt}`}>{ASK_IDENTITY_QUESTION_ABOVE}</a>
              </p>
            </>
          ) : (
            <p>{prep.opener ?? prep.verifyQuestion}</p>
          )}
        </div>
      ) : prep.opener ? (
        <div className={`say ${c.say}`} data-prep="say" id="say-this">
          <H className={c.sayLabel}>{SAY_THIS}</H>
          <p className={c.opener}>{prep.opener}</p>
          {prep.question ? (
            <>
              <p className={c.onceRouted}>{ONCE_ROUTED}</p>
              <p className="say-question" data-prep="question">
                {prep.question}
              </p>
            </>
          ) : null}
          {prep.questionCaveat ? (
            <p className={c.questionCaveat} data-prep="caveat" data-field="packing-caveat">
              <Uncertain>{prep.questionCaveat}</Uncertain>
            </p>
          ) : null}
        </div>
      ) : null}

      {children}

      {/* A closed disclosure with the same cue as every other one: a chevron (drawn in CSS, as for .disclosure) that
          turns when open (B12). The native <details>/<summary> pair exposes the expanded state to assistive tech. */}
      {prep.followUps.length || prep.voicemail ? (
        <details className={c.scripts} data-field="scripts">
          <summary>{SCRIPTS}</summary>
          <div className={c.scriptsBody}>
            {prep.followUps.length ? (
              <>
                <p className={c.scriptLabel}>Follow-ups</p>
                <ul className={c.scriptList}>
                  {prep.followUps.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {prep.voicemail ? (
              <>
                <p className={c.scriptLabel}>Voicemail</p>
                <p className={c.scriptText}>{prep.voicemail}</p>
              </>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}
