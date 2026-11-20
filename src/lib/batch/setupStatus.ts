/**
 * The most recent setup problem live research hit with a configured key — the key was rejected, access was denied,
 * web search is turned off for the organization, the model is unknown — kept in settings `research_last_setup_error`
 * so the UI can show **Setup needed** with the provider's actionable message next to "Configured".
 *
 * - Recorded by the run executor when the Claude provider reports a setup error (thrown, or as the interruption of a
 *   partial job). Cleared when a live (non-fixture) research job completes without one.
 * - Stored with a fingerprint of the key + model it happened with: once ANTHROPIC_API_KEY or ANTHROPIC_MODEL changes,
 *   the old problem is no longer reported. The key itself is never stored, logged or returned.
 *
 * Kept free of the research orchestrators so GET /api/settings/providers stays light.
 */
import type { DB } from "../db";
import type { ProviderStatus } from "../api-types";
import { getSetting, setSetting } from "../repo";
import { getProviderStatus } from "../research/providers";
import { sha256 } from "../util/ids";

export const SETUP_ERROR_KEY = "research_last_setup_error";

interface StoredSetupError {
  message: string;
  at: string;
  /** Fingerprint of the key + model the error happened with (not the key). */
  config: string | null;
}

/** Fingerprint of the live research configuration, or null when Claude is not the configured provider. */
function configFingerprint(env: NodeJS.ProcessEnv, status: ProviderStatus): string | null {
  if (status.search.provider !== "claude") return null;
  const key = (env.ANTHROPIC_API_KEY ?? "").trim();
  return sha256(`sdr-setup-check\n${key}\n${status.search.model ?? ""}`).slice(0, 16);
}

export function recordSetupError(db: DB, message: string, at: Date, env: NodeJS.ProcessEnv = process.env): void {
  const config = configFingerprint(env, getProviderStatus(env));
  setSetting(db, SETUP_ERROR_KEY, { message: message.slice(0, 500), at: at.toISOString(), config } satisfies StoredSetupError);
}

export function clearSetupError(db: DB): void {
  if (getSetting<StoredSetupError | null>(db, SETUP_ERROR_KEY, null)) setSetting(db, SETUP_ERROR_KEY, null);
}

/** The stored setup problem when it applies to the current configuration, else null. */
export function lastSetupError(db: DB, env: NodeJS.ProcessEnv = process.env, status: ProviderStatus = getProviderStatus(env)): { message: string; at: string } | null {
  const rec = getSetting<StoredSetupError | null>(db, SETUP_ERROR_KEY, null);
  if (!rec || typeof rec.message !== "string" || !rec.message) return null;
  const current = configFingerprint(env, status);
  if (!current || rec.config !== current) return null;
  return { message: rec.message, at: rec.at };
}

/** ProviderStatus with `search.lastSetupError` merged in (GET /api/settings/providers, workspace header). */
export function providerStatusFor(db: DB, env: NodeJS.ProcessEnv = process.env): ProviderStatus {
  const status = getProviderStatus(env);
  let last: { message: string; at: string } | null = null;
  try {
    last = lastSetupError(db, env, status);
  } catch {
    last = null; // settings unavailable: report configuration only
  }
  return { ...status, search: { ...status.search, lastSetupError: last } };
}
