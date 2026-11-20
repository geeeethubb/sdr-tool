/**
 * Live research status for the UI (pure, unit-tested): Claude web search configured, Setup needed (missing key,
 * rejected key, web search turned off, unknown model), fixture data, or turned off. Settings shows the full row;
 * Research, briefs and saved searches show one actionable line that links to Settings.
 *
 * The wording follows where the app runs (`ProviderStatus.hosting`, src/lib/hosting.ts): locally "… .env.local, then
 * restart the app"; on Vercel "… Vercel → Project → Settings → Environment Variables, then redeploy".
 */
import type { ProviderStatus } from "@/lib/api-types";
import { fmtShortDate } from "@/lib/client/format";
import { addEnvAction, fixThenRetryNote, geocoderAction, hostingOf, modelOverrideNote, removeSearchOffAction } from "@/lib/hosting";

export const ANTHROPIC_KEY_ENV = "ANTHROPIC_API_KEY";
export const ANTHROPIC_MODEL_ENV = "ANTHROPIC_MODEL";
export const APOLLO_KEY_ENV = "APOLLO_API_KEY";

/** "Add ANTHROPIC_API_KEY to .env.local, then restart the app" (Vercel: "… in Vercel → Project → Settings → Environment Variables, then redeploy"). */
export { addEnvAction };

export type LiveResearchKind = "ready" | "fixture" | "missing_key" | "off" | "setup_error" | "unknown";

export interface LiveResearchState {
  kind: LiveResearchKind;
  /** Live research cannot run until the rep changes configuration (missing key, setup error, turned off). */
  setupNeeded: boolean;
  /** "Claude web search · claude-opus-5-5", "Fixture corpus …". */
  label: string;
  model: string | null;
  /** The one thing to do, e.g. "Add ANTHROPIC_API_KEY to .env.local, then restart the app". */
  action: string | null;
  /** Most recent setup problem a run hit with a configured key (rejected key, web search turned off …). */
  error: { message: string; at: string | null } | null;
}

function claudeLabel(model: string | null | undefined): string {
  return model ? `Claude web search · ${model}` : "Claude web search";
}

export function liveResearchState(p: ProviderStatus | null | undefined): LiveResearchState {
  if (!p) return { kind: "unknown", setupNeeded: false, label: "Claude web search", model: null, action: null, error: null };
  const hosting = hostingOf(p);
  const s = p.search;
  const model = s.model ?? null;
  if (s.provider === "fixture") {
    return { kind: "fixture", setupNeeded: false, label: s.label || "Fixture corpus (test data)", model: null, action: null, error: null };
  }
  const err = s.lastSetupError && s.lastSetupError.message ? { message: s.lastSetupError.message, at: s.lastSetupError.at ?? null } : null;
  if (s.configured && err) {
    return { kind: "setup_error", setupNeeded: true, label: claudeLabel(model), model, action: err.message, error: err };
  }
  if (s.configured) return { kind: "ready", setupNeeded: false, label: claudeLabel(model), model, action: null, error: null };
  if (!s.missing && s.provider === "none" && /SEARCH_PROVIDER/.test(s.label)) {
    return { kind: "off", setupNeeded: true, label: s.label, model, action: removeSearchOffAction(hosting), error: null };
  }
  return { kind: "missing_key", setupNeeded: true, label: claudeLabel(model), model, action: addEnvAction(s.missing || ANTHROPIC_KEY_ENV, hosting), error: err };
}

/**
 * The one short line shown on Research, briefs and saved searches when live research needs setup, e.g.
 * "Live research: Setup needed — Add ANTHROPIC_API_KEY to .env.local, then restart the app". null when ready.
 */
export function setupLine(p: ProviderStatus | null | undefined): string | null {
  const st = liveResearchState(p);
  if (!st.setupNeeded || !st.action) return null;
  return `Live research: Setup needed — ${st.action}`;
}

/** "Anthropic rejected the key · Nov 18" (the date says how old the problem is). */
export function setupErrorText(error: { message: string; at: string | null } | null): string | null {
  if (!error) return null;
  return error.at ? `${error.message} · ${fmtShortDate(error.at)}` : error.message;
}

/* ------------------------------------------------------------------ */
/* Settings → Providers rows                                           */
/* ------------------------------------------------------------------ */

export type ProviderRowState = "configured" | "setup" | "fixture" | "optional";

export interface ProviderRow {
  key: "research" | "apollo" | "geocoder";
  name: string;
  value: string;
  state: ProviderRowState;
  stateLabel: string;
  /** The exact action, e.g. "Add ANTHROPIC_API_KEY to .env.local, then restart the app." */
  action: string | null;
  /** Last setup error with its date ("Anthropic rejected the key · Nov 18"). */
  error: string | null;
  notes: string[];
}

const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

export function providerRows(p: ProviderStatus): ProviderRow[] {
  const st = liveResearchState(p);
  const hosting = hostingOf(p);
  const modelNote = st.model ? [modelOverrideNote(st.model, hosting)] : [];
  let research: ProviderRow;
  switch (st.kind) {
    case "fixture":
      research = { key: "research", name: "Live research", value: st.label, state: "fixture", stateLabel: "Fixture data", action: null, error: null, notes: ["Offline test corpus; every result is labeled Fixture."] };
      break;
    case "setup_error":
      research = {
        key: "research",
        name: "Live research",
        value: st.label,
        state: "setup",
        stateLabel: "Setup needed",
        action: null,
        error: setupErrorText(st.error),
        notes: [fixThenRetryNote(hosting), ...modelNote],
      };
      break;
    case "missing_key":
    case "off":
      research = {
        key: "research",
        name: "Live research",
        value: st.label,
        state: "setup",
        stateLabel: "Setup needed",
        action: st.action ? sentence(st.action) : null,
        error: setupErrorText(st.error),
        notes: ["Saved research shows meanwhile.", ...modelNote],
      };
      break;
    default:
      research = { key: "research", name: "Live research", value: st.label, state: "configured", stateLabel: "Configured", action: null, error: null, notes: modelNote };
  }

  const apolloMissing = p.apollo.missing || APOLLO_KEY_ENV;
  const apollo: ProviderRow = p.apollo.configured
    ? { key: "apollo", name: "Contact lookup (optional)", value: "Apollo", state: "configured", stateLabel: "Configured", action: null, error: null, notes: ["Find people and enrich one selected person from a facility page."] }
    : {
        key: "apollo",
        name: "Contact lookup (optional)",
        value: `Apollo — add ${apolloMissing}`,
        state: "optional",
        stateLabel: "Optional",
        action: sentence(addEnvAction(apolloMissing, hosting)),
        error: null,
        notes: ["Research and calling work without it."],
      };

  const geocoder: ProviderRow = p.geocoder.configured
    ? { key: "geocoder", name: "Territory geocoding (optional)", value: p.geocoder.provider === "census" ? "US Census" : p.geocoder.provider, state: "configured", stateLabel: "Configured", action: null, error: null, notes: ["Territory checks use geocoded points."] }
    : {
        key: "geocoder",
        name: "Territory geocoding (optional)",
        value: "Off",
        state: "optional",
        stateLabel: "Optional",
        action: geocoderAction(hosting),
        error: null,
        notes: ["Territory checks use the street address and ZIP meanwhile."],
      };

  return [research, apollo, geocoder];
}

/** Run provider as stored on a run ("claude", "fixture", "saved", "none") in words. */
export function providerName(provider: string | null | undefined): string {
  switch (provider) {
    case "claude":
      return "Claude web search";
    case "fixture":
      return "Fixture corpus (test data)";
    case "saved":
      return "Saved research";
    case null:
    case undefined:
    case "":
    case "none":
      return "—";
    default:
      return provider;
  }
}
