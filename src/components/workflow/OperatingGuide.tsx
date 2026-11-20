"use client";
/**
 * The SDR operating guide: a table of contents, then eight chapters, each a <details> whose <summary> carries the
 * chapter heading (native disclosure state; find-in-page opens it). The chapter id is its deep link: opening
 * /workflow#read-a-brief (or following a contextual help link) opens that chapter, scrolls it into view below the
 * sticky header and moves focus to its summary. "#admin-setup" opens chapter 8 and lands on its admin subsection.
 *
 * The way back: when the help link carried a valid ?from (checked on the server, guideNav.safeFrom), a "Back to …"
 * link to that exact URL sits at the top of the opened chapter (or at the top of the page when no chapter is
 * targeted). Without one, a same-origin referrer offers history.back(); otherwise nothing is shown.
 */
import Link from "next/link";
import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { ICON } from "@/components/ui/icons";
import type { Hosting } from "@/lib/hosting";
import { chapterSteps, guideChaptersFor, type GuideChapter, type GuideSection, type GuideText } from "./guide";
import { chapterForHash, sameOriginReferrer, type ChapterId } from "./guideNav";
import s from "./workflow.module.css";

export interface GuideBack {
  /** A validated internal path (safeFrom). */
  href: string;
  /** "Back to World Pantry brief". */
  label: string;
}

type Target = ReturnType<typeof chapterForHash>;

/** The chapter (and anchor) the URL hash points at; null on the server and before hydration. */
export function useGuideTarget(): [Target, (t: Target) => void] {
  const [target, setTarget] = useState<Target>(null);
  useEffect(() => {
    const sync = () => {
      const next = chapterForHash(window.location.hash);
      setTarget((prev) => (prev?.chapter === next?.chapter && prev?.anchor === next?.anchor ? prev : next));
    };
    sync();
    // After a client-side navigation the router may write the URL (and its hash) just after this page mounts.
    const frame = requestAnimationFrame(sync);
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  return [target, setTarget];
}

/** Open the targeted chapter, bring its anchor below the sticky header into view, and focus it. */
function reveal(target: NonNullable<Target>) {
  const chapter = document.getElementById(target.chapter);
  if (chapter instanceof HTMLDetailsElement) chapter.open = true;
  const anchor = document.getElementById(target.anchor) ?? chapter;
  const focusEl: HTMLElement | null =
    target.anchor === target.chapter ? (chapter?.querySelector<HTMLElement>("summary") ?? null) : (anchor?.querySelector<HTMLElement>("[data-focus-target]") ?? anchor);
  requestAnimationFrame(() => {
    anchor?.scrollIntoView({ block: "start" });
    focusEl?.focus({ preventScroll: true });
  });
}

/** "Back to …" (validated ?from), else history.back() for a same-origin referrer, else nothing. */
export function GuideBackLink({ back }: { back: GuideBack | null }) {
  const [canGoBack, setCanGoBack] = useState(false);
  useEffect(() => {
    setCanGoBack(!back && sameOriginReferrer(document.referrer, window.location.origin));
  }, [back]);
  if (back) {
    return (
      <p className={s.backLine}>
        <Link href={back.href} className={s.backLink} data-guide-back="from">
          <ArrowLeft size={ICON} aria-hidden />
          {back.label}
        </Link>
      </p>
    );
  }
  if (!canGoBack) return null;
  return (
    <p className={s.backLine}>
      <button type="button" className={`btn-link ${s.backLink}`} onClick={() => window.history.back()} data-guide-back="history">
        <ArrowLeft size={ICON} aria-hidden />
        Back to the previous page
      </button>
    </p>
  );
}

/** The page-level way back: shown while no chapter is targeted (the targeted chapter shows it otherwise). */
export function PageBackLink({ back }: { back: GuideBack | null }) {
  const [target] = useGuideTarget();
  return target ? null : <GuideBackLink back={back} />;
}

/** A run of guide text: controls in bold, excerpts and openers as quotations, internal links as links. */
export function GuideRuns({ parts }: { parts: readonly GuideText[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (typeof p === "string") return <span key={i}>{p}</span>;
        if ("control" in p)
          return (
            <strong key={i} className={s.control} data-control-page={p.control.page}>
              {p.text ?? p.control.label}
            </strong>
          );
        if ("quote" in p)
          return (
            <q key={i} className={s.quote}>
              {p.quote}
            </q>
          );
        return p.link.startsWith("#") ? (
          <a key={i} href={p.link}>
            {p.text}
          </a>
        ) : (
          <Link key={i} href={p.link}>
            {p.text}
          </Link>
        );
      })}
    </>
  );
}

function Steps({ steps }: { steps: readonly { parts: GuideText[] }[] }) {
  return (
    <ol className={s.guideSteps}>
      {steps.map((st, i) => (
        <li key={i}>
          <GuideRuns parts={st.parts} />
        </li>
      ))}
    </ol>
  );
}

function Subsection({ sec }: { sec: GuideSection }) {
  return (
    <section id={sec.id} className={s.subsection} aria-labelledby={`${sec.id}-title`}>
      <h4 id={`${sec.id}-title`} className={s.subsectionTitle} tabIndex={-1} data-focus-target="">
        {sec.title}
      </h4>
      <h5 className={s.partTitle}>When to use it</h5>
      <p className={s.guideText}>
        <GuideRuns parts={sec.whenToUse} />
      </p>
      <h5 className={s.partTitle}>Steps</h5>
      <Steps steps={sec.steps} />
      <h5 className={s.partTitle}>What success looks like</h5>
      <p className={s.guideText}>
        <GuideRuns parts={sec.success} />
      </p>
    </section>
  );
}

function Chapter({ ch, fresh, backNode }: { ch: GuideChapter; fresh: boolean; backNode: ReactNode }) {
  const titleId = `${ch.id}-title`;
  return (
    <details id={ch.id} className={s.chapter} data-chapter={ch.id}>
      <summary className={s.chapterSummary}>
        <h3 id={titleId} className={s.chapterTitle}>
          <span className={s.num}>{ch.n}.</span> {ch.title}
        </h3>
      </summary>
      <div className={s.chapterBody}>
        {backNode}
        <h4 className={s.partTitle}>When to use it</h4>
        <p className={s.guideText}>
          <GuideRuns parts={ch.whenToUse} />
        </p>
        <h4 className={s.partTitle}>Steps</h4>
        <Steps steps={chapterSteps(ch, fresh)} />
        {ch.examples.map((ex) => (
          <div key={ex.title} className={s.example}>
            <h4 className={s.exampleTitle}>{ex.title}</h4>
            <p className={s.exampleBasis}>{ex.basis === "sample" ? "Sample data, not a real company or person" : "From the saved public records"}</p>
            <p className={s.guideText}>
              <GuideRuns parts={ex.parts} />
            </p>
          </div>
        ))}
        <h4 className={s.partTitle}>What success looks like</h4>
        <p className={s.guideText}>
          <GuideRuns parts={ch.success} />
        </p>
        {ch.sections?.map((sec) => <Subsection key={sec.id} sec={sec} />)}
        <p className={s.chapterLinks}>
          {ch.links.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.text}
            </Link>
          ))}
          <a href={`#${ch.id}`}>Link to this chapter</a>
        </p>
      </div>
    </details>
  );
}

export interface OperatingGuideProps {
  /** Fresh workspace (the batch has not been launched): chapter 1 starts with Run first research batch. */
  fresh: boolean;
  back: GuideBack | null;
  /** Where the workbench runs (from the server; absent = local). On Vercel one data-location sentence differs. */
  hosting?: Hosting;
  chapters?: readonly GuideChapter[];
}

export function OperatingGuide({ fresh, back, hosting = "local", chapters = guideChaptersFor(hosting) }: OperatingGuideProps) {
  const [target, setTarget] = useGuideTarget();

  useEffect(() => {
    if (target) reveal(target);
  }, [target]);

  // A contents link to the chapter already in the hash fires no hashchange: open and focus it directly.
  const onContents = useCallback(
    (e: MouseEvent<HTMLAnchorElement>, id: ChapterId) => {
      if (window.location.hash !== `#${id}`) return;
      e.preventDefault();
      // A new object re-runs the reveal effect even though the chapter is the same.
      setTarget({ ...chapterForHash(id)! });
    },
    [setTarget],
  );

  return (
    <section id="operating-guide" className={s.guide} aria-labelledby="guide-h">
      <h2 id="guide-h" className={s.guideTitle}>
        SDR operating guide
      </h2>
      <nav aria-label="Guide chapters">
        <ol className={s.toc}>
          {chapters.map((ch) => (
            <li key={ch.id}>
              <a href={`#${ch.id}`} onClick={(e) => onContents(e, ch.id)}>
                {ch.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <div className={s.chapters}>
        {chapters.map((ch) => (
          <Chapter key={ch.id} ch={ch} fresh={fresh} backNode={target?.chapter === ch.id ? <GuideBackLink back={back} /> : null} />
        ))}
      </div>
    </section>
  );
}
