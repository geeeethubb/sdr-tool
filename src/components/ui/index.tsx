"use client";
/**
 * Shared UI primitives. Status is always icon + short label (never color alone); icon-only buttons need aria-label.
 * Labels come from src/lib/client/vocabulary.ts so provenance and evidence read the same on every screen.
 */
import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Archive,
  BadgeCheck,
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

export type Tone = "ok" | "warn" | "bad" | "info" | "accent" | "neutral" | "outline";

export function Pill({ tone = "neutral", icon: Icon, children, title }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; title?: string }) {
  return (
    <span className={`pill pill-${tone}`} title={title}>
      {Icon ? <Icon size={13} aria-hidden /> : null}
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
 * Where data came from ("Live research", "Saved public record", …). Saved research shows its original date, with the
 * year when it is not this year. Fixtures are always labeled. `demo` is accepted for compatibility: a saved demo
 * record is a saved public record and reads the same.
 */
export function ProvenanceBadge({ provenance, date }: { provenance: Provenance; date?: string | null; demo?: boolean }) {
  const p = PROVENANCE_LOOK[provenance] ?? PROVENANCE_LOOK.saved;
  const label = PROVENANCE_LABEL[provenance] ?? provenance;
  const shown = date ? fmtSourceDate(date) : null;
  return (
    <Pill tone={p.tone} icon={p.icon} title={shown ? `${label} · ${shown}` : label}>
      {label}
      {shown ? <span className="tnum"> · {shown}</span> : null}
    </Pill>
  );
}

/** Evidence status: Published · Rep-confirmed · Confirmed on call · Unverified (a hypothesis). */
const EVIDENCE: Record<EvidenceStatus, { label: string; icon: LucideIcon; tone: Tone }> = {
  published: { label: ROUTE_BASIS_LABEL.published, icon: BadgeCheck, tone: "ok" },
  rep_confirmed: { label: ROUTE_BASIS_LABEL.rep_confirmed, icon: UserCheck, tone: "ok" },
  call_confirmed: { label: ROUTE_BASIS_LABEL.call_confirmed, icon: PhoneCall, tone: "ok" },
  hypothesis: { label: scopeLabel("unverified"), icon: CircleHelp, tone: "warn" },
};

export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const e = EVIDENCE[status];
  return (
    <Pill tone={e.tone} icon={e.icon}>
      {e.label}
    </Pill>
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
        <ExternalLink size={12} aria-hidden />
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

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <p>{children}</p>
      {action ? <div style={{ marginTop: 12 }}>{action}</div> : null}
    </div>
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
