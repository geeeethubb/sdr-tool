"use client";
/**
 * Shared UI primitives. Status is always icon + short label (never color alone); icon-only buttons need aria-label.
 * Labels come from src/lib/client/vocabulary.ts so provenance and evidence read the same on every screen.
 */
import { useEffect, useState, type DetailsHTMLAttributes, type ReactNode } from "react";
import {
  AlertTriangle,
  Archive,
  BadgeCheck,
  ChevronRight,
  CircleDashed,
  CircleHelp,
  ExternalLink,
  FlaskConical,
  Globe,
  Loader2,
  PhoneCall,
  Upload,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import type { EvidenceStatus, Provenance } from "@/lib/types";
import type { SourceView } from "@/lib/api-types";
import { fmtSourceDate } from "@/lib/client/format";
import { PROVENANCE_LABEL, ROUTE_BASIS_LABEL, evidenceDates, scopeLabel } from "@/lib/client/vocabulary";
import { ICON, ICON_LG as ICON_LG_SIZE, Icons } from "./icons";

export type Tone = "ok" | "warn" | "bad" | "info" | "accent" | "neutral" | "outline";

export function Pill({ tone = "neutral", icon: Icon, children, title }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; title?: string }) {
  return (
    <span className={`pill pill-${tone}`} title={title}>
      {Icon ? <Icon size={ICON} aria-hidden /> : null}
      {children}
    </span>
  );
}

/** Icon and tone per provenance; the words come from PROVENANCE_LABEL. */
const PROVENANCE_LOOK: Record<Provenance, { icon: LucideIcon; tone: Tone }> = {
  live: { icon: Globe, tone: "ok" },
  saved: { icon: Archive, tone: "neutral" },
  fixture: { icon: FlaskConical, tone: "warn" },
  import: { icon: Upload, tone: "info" },
  manual: { icon: UserCheck, tone: "neutral" },
  call: { icon: PhoneCall, tone: "info" },
  apollo: { icon: CircleDashed, tone: "outline" },
};

/**
 * Where data came from ("Live research", "Saved public record", …), as plain metadata (icon + words, no pill:
 * decision 10 keeps pills for selectable filters and consequential status). Fixtures keep the warn pill, so test data
 * is never mistaken for research. Saved research shows its original date, with the year when it is not this year.
 * `demo` is accepted for compatibility: a saved demo record is a saved public record and reads the same.
 */
export function ProvenanceBadge({ provenance, date }: { provenance: Provenance; date?: string | null; demo?: boolean }) {
  const p = PROVENANCE_LOOK[provenance] ?? PROVENANCE_LOOK.saved;
  const label = PROVENANCE_LABEL[provenance] ?? provenance;
  const shown = date ? fmtSourceDate(date) : null;
  const title = shown ? `${label} · ${shown}` : label;
  if (provenance === "fixture")
    return (
      <Pill tone={p.tone} icon={p.icon} title={title}>
        {label}
        {shown ? <span className="tnum"> · {shown}</span> : null}
      </Pill>
    );
  const Icon = p.icon;
  return (
    <span className="meta inline provenance" title={title} style={{ gap: 4, display: "inline-flex", flexWrap: "nowrap" }}>
      <Icon size={ICON} aria-hidden />
      {label}
      {shown ? <span className="tnum"> · {shown}</span> : null}
    </span>
  );
}

/** Evidence status: Published · Rep-confirmed · Confirmed on call · Unverified (a hypothesis). */
const EVIDENCE: Record<EvidenceStatus, { label: string; icon: LucideIcon; tone: Tone }> = {
  published: { label: ROUTE_BASIS_LABEL.published, icon: BadgeCheck, tone: "ok" },
  rep_confirmed: { label: ROUTE_BASIS_LABEL.rep_confirmed, icon: UserCheck, tone: "ok" },
  call_confirmed: { label: ROUTE_BASIS_LABEL.call_confirmed, icon: PhoneCall, tone: "ok" },
  hypothesis: { label: scopeLabel("unverified"), icon: CircleHelp, tone: "warn" },
};

/**
 * Evidence status as plain metadata text (decision 10): published / rep- or call-confirmed read as words; a hypothesis
 * reads in amber with its label and icon (Uncertain), never color alone.
 */
export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const e = EVIDENCE[status];
  if (status === "hypothesis") return <Uncertain>{e.label}</Uncertain>;
  return <span className="meta evidence-status">{e.label}</span>;
}

/** Amber uncertainty with a visible text label ("Packing method unconfirmed", "Site unverified", "Page date unknown"). */
export function Uncertain({ children, title, tint }: { children: ReactNode; title?: string; tint?: boolean }) {
  const Icon = Icons.uncertain;
  return (
    <span className={`uncertain${tint ? " uncertain--tint" : ""}`} title={title}>
      <Icon size={ICON} aria-hidden />
      <span>{children}</span>
    </span>
  );
}

/**
 * The disclosure cue (B12: chevrons only on disclosures). Put it first inside a <summary> and nowhere else: the global
 * `.disclosure-chevron` rule turns it a quarter when its own <details> opens.
 */
export function DisclosureChevron({ size = ICON }: { size?: number }) {
  return <ChevronRight size={size} aria-hidden className="disclosure-chevron" />;
}

/**
 * A compact disclosure for secondary detail inside a row or a cell ("Why", "Query", "Sample rows"). The summary is a
 * control, never a bare grey label: the shared chevron that turns when open, a pointer and hover state, a 32px target
 * (44px on phones) and the global focus ring (`.disclosure-sm` in globals.css). The native <details>/<summary> pair
 * exposes the expanded state to assistive tech. Section-level rows use the `.disclosure` class instead.
 */
export function InlineDisclosure({
  summary,
  className,
  children,
  ...details
}: { summary: ReactNode; className?: string; children?: ReactNode } & Omit<DetailsHTMLAttributes<HTMLDetailsElement>, "children" | "className">) {
  return (
    <details {...details} className={className ? `disclosure-sm ${className}` : "disclosure-sm"}>
      <summary>
        <DisclosureChevron />
        {summary}
      </summary>
      {children}
    </details>
  );
}

/**
 * A source's dates with their kind (vocabulary.evidenceDates), as the brief and facility evidence word them: the page's
 * own date first ("Documented in 2022" for an old record of work or equipment, "Dated Sep 20, 2022", or "Page date
 * unknown"), then the retrieval — or, for rep- or call-confirmed evidence, the confirmation — date.
 */
export function sourceDatesLabel(
  source: Pick<SourceView, "publishedAt" | "retrievedAt">,
  opts: { retrievedAt?: string | null; field?: string | null; status?: EvidenceStatus | null; observedAt?: string | null; now?: Date } = {},
): string {
  const confirmedBy = opts.status === "rep_confirmed" ? "rep" : opts.status === "call_confirmed" ? "call" : null;
  const parts = evidenceDates({
    publishedAt: source.publishedAt ?? null,
    retrievedAt: opts.retrievedAt || source.retrievedAt || null,
    confirmedAt: confirmedBy ? (opts.observedAt ?? null) : null,
    confirmedBy,
    field: opts.field ?? null,
    now: opts.now,
  });
  return [parts.source, parts.checked].filter(Boolean).join(" · ");
}

export function SourceLink({
  source,
  compact,
  retrievedAt,
  field,
  status,
  observedAt,
}: {
  source: Pick<SourceView, "url" | "title" | "domain" | "publishedAt" | "retrievedAt">;
  compact?: boolean;
  /** The evidence row's own retrieval date (live research); else the source's. */
  retrievedAt?: string | null;
  /** The claim's field, so an old source about equipment or work steps reads "Documented in YYYY". */
  field?: string | null;
  status?: EvidenceStatus | null;
  observedAt?: string | null;
}) {
  const dates = sourceDatesLabel(source, { retrievedAt, field, status, observedAt });
  const isHttp = /^https?:\/\//.test(source.url);
  const label = compact ? source.domain ?? source.title ?? source.url : source.title ?? source.domain ?? source.url;
  // The dates sit beside the link (not inside its name) and may wrap on a narrow screen.
  const when = dates ? <span className="faint tnum"> · {dates}</span> : null;
  if (!isHttp)
    return (
      <span className="inline small" style={{ gap: 4, minWidth: 0 }}>
        <span className="truncate">{label}</span>
        {when}
      </span>
    );
  return (
    <span className="inline small" style={{ gap: 4, minWidth: 0 }}>
      <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="inline" style={{ gap: 4, flexWrap: "nowrap", minWidth: 0 }}>
        <span className="truncate">{label}</span>
        <ExternalLink size={ICON} aria-hidden />
        <span className="sr-only">(opens in new tab)</span>
      </a>
      {when}
    </span>
  );
}

export function Spinner({ label = "Loading", size = 16 }: { label?: string; size?: number }) {
  return (
    <span className="inline faint" role="status">
      <Loader2 size={size} className="spin" aria-hidden />
      <span className="small">{label}</span>
    </span>
  );
}

/**
 * Page-level empty state (decision 12): heading, at most one sentence, the action row (one primary at most) and a
 * secondary links row, start-aligned with the h1 (class .empty-page, no panel). Without `title` it renders the legacy
 * panel, so old callers keep working. The root carries data-empty-state (and data-state when given).
 */
export function EmptyState({
  title,
  children,
  action,
  secondary,
  icon: Icon,
  headingLevel = 2,
  state,
}: {
  title?: ReactNode;
  /** The sentence (page) or legacy body (panel). */
  children?: ReactNode;
  /** One primary at most. */
  action?: ReactNode;
  /** Secondary links row. */
  secondary?: ReactNode;
  /** Only when it identifies the state. */
  icon?: LucideIcon;
  headingLevel?: 2 | 3;
  /** → data-state. */
  state?: string;
}) {
  if (title == null || title === false) {
    return (
      <div className="empty" data-empty-state="" data-state={state}>
        <p>{children}</p>
        {action ? <div style={{ marginTop: 12 }}>{action}</div> : null}
        {secondary ? <div style={{ marginTop: 8 }}>{secondary}</div> : null}
      </div>
    );
  }
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <section className="empty-page" data-empty-state="" data-state={state}>
      <Heading className="empty-page-title inline" style={{ gap: 8 }}>
        {Icon ? <Icon size={ICON_LG_SIZE} aria-hidden /> : null}
        {title}
      </Heading>
      {children ? <p className="empty-page-text">{children}</p> : null}
      {action ? <div className="empty-page-actions">{action}</div> : null}
      {secondary ? <div className="empty-page-secondary">{secondary}</div> : null}
    </section>
  );
}

export function ErrorNotice({ error, onRetry }: { error: { message: string } | string; onRetry?: () => void }) {
  const msg = typeof error === "string" ? error : error.message;
  return (
    <div className="notice notice-bad" role="alert">
      <AlertTriangle size={16} aria-hidden style={{ flex: "none", marginTop: 2 }} />
      <span style={{ flex: 1 }}>{msg}</span>
      {onRetry ? (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

/**
 * Persistent confirmation that stays until dismissed (no time limit, WCAG 2.2.1): the message is announced
 * (role=status); links and the Dismiss button sit beside it, outside the live region.
 */
export function StatusNote({ children, actions, onDismiss, tone = "neutral" }: { children: ReactNode; actions?: ReactNode; onDismiss?: () => void; tone?: "neutral" | "ok" | "warn" }) {
  return (
    <div className={`status-note${tone === "neutral" ? "" : ` status-note-${tone}`}`}>
      <div role="status" aria-live="polite" className="status-note-text">
        {children}
      </div>
      {actions || onDismiss ? (
        <div className="status-note-actions">
          {actions}
          {onDismiss ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Small transient confirmation (role=status so screen readers announce it). */
export function useToast(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  const node = msg ? (
    <div className="toast" role="status" aria-live="polite">
      {msg}
    </div>
  ) : null;
  return [node, setMsg];
}
