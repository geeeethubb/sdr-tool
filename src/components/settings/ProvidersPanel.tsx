"use client";
/**
 * Provider status: live research (Claude web search · model) Configured / Setup needed with the exact action and
 * the last setup error with its date; Apollo contact lookup and geocoding are optional. Keys are never shown.
 */
import { AlertTriangle, CircleCheck, FlaskConical, KeyRound } from "lucide-react";
import type { ProviderStatus } from "@/lib/api-types";
import { useApi } from "@/lib/client/api";
import { ErrorNotice, Pill, Spinner } from "@/components/ui";
import { providerRows, type ProviderRow } from "@/components/research/liveResearch";
import s from "./settings.module.css";
import { ICON } from "@/components/ui/icons";

export { providerRows };

/** Wraps env var names (ANTHROPIC_API_KEY, .env.local …) in a code-styled span; the rest stays plain text. */
function withEnvVars(text: string) {
  const parts = text.split(/(\b[A-Z][A-Z0-9]*_[A-Z0-9_]+(?:=[a-z]+)?\b|\b[A-Z]{3,}=[a-z]+\b|\.env\.local)/g);
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <span key={i} className={s.envVar}>
        {p}
      </span>
    ) : (
      p
    ),
  );
}

function StatePill({ row }: { row: ProviderRow }) {
  switch (row.state) {
    case "fixture":
      return (
        <Pill tone="warn" icon={FlaskConical}>
          {row.stateLabel}
        </Pill>
      );
    case "configured":
      return (
        <Pill tone="ok" icon={CircleCheck}>
          {row.stateLabel}
        </Pill>
      );
    case "setup":
      return (
        <Pill tone="warn" icon={KeyRound}>
          {row.stateLabel}
        </Pill>
      );
    default:
      // "Optional" is not a consequential status: plain words, no pill.
      return <span className={s.providerPlain}>{row.stateLabel}</span>;
  }
}

/** Presentational list (no fetching), rendered once the status has loaded. */
export function ProvidersList({ status }: { status: ProviderStatus }) {
  return (
    <>
      <ul className={`grid-list ${s.providers}`}>
        {providerRows(status).map((r) => (
          <li key={r.key} className={`grid-row ${s.provider}`} data-provider={r.key}>
            {/* The spaces keep the parts apart as text (copy, a block fallback); a grid row does not render them. */}
            <span className={s.providerName}>{r.name}</span>{" "}
            <span className={s.providerValue}>{r.value}</span>{" "}
            <span className={s.providerState}>
              <StatePill row={r} />
            </span>
            <div className={`${s.providerDetail} small`}>
              {r.action ? <p className={s.providerAction}>{withEnvVars(r.action)}</p> : null}
              {r.error ? (
                <p className={s.providerError} role="status">
                  <AlertTriangle size={ICON} aria-hidden />
                  <span>{r.error}</span>
                </p>
              ) : null}
              {r.notes.map((n) => (
                <p key={n} className="muted">
                  {withEnvVars(n)}
                </p>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <p className="small muted" style={{ marginTop: 10 }}>
        Caller: <span className="strong">{status.sdrName}</span>
        {status.callbackNumber ? (
          <span className="tnum"> · callback {status.callbackNumber}</span>
        ) : (
          <>
            {" "}
            · set <span className={s.envVar}>SDR_CALLBACK_NUMBER</span> for voicemail scripts
          </>
        )}
      </p>
    </>
  );
}

export function ProvidersPanel() {
  const q = useApi<ProviderStatus>("/api/settings/providers");
  if (!q.data) return q.error ? <ErrorNotice error={q.error} onRetry={() => void q.reload()} /> : <Spinner />;
  return <ProvidersList status={q.data} />;
}
