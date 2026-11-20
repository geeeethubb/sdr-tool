/**
 * Provider selection from the server environment. Keys are read here (server-side only) and never returned:
 * getProviderStatus() reports what is configured, not the values.
 *
 * - SEARCH_PROVIDER=fixture → the labeled offline fixture corpus (test data).
 * - SEARCH_PROVIDER=none    → no live research.
 * - otherwise               → Claude (Messages API + hosted web search/fetch) when ANTHROPIC_API_KEY is set, is
 *                             not the .env.example placeholder and is one run of printable ASCII (a key with a line
 *                             break or inner space is reported as malformed: Setup needed, never sent).
 *                             ANTHROPIC_MODEL optionally overrides the model.
 *
 * Instances are cached per configuration signature on globalThis (shared across Next.js dev hot reloads).
 */
import type { ProviderStatus } from "../api-types";
import { hostingFromEnv, malformedKeyLabel } from "../hosting";
import { sha256 } from "../util/ids";
import { parsePhone } from "../util/phone";
import { ClaudeWebResearch, DEFAULT_CLAUDE_MODEL } from "./claude";
import { FIXTURE_LABEL } from "./fixtures/corpus";
import { FixtureFetcher, FixtureSearchProvider } from "./fixtureProvider";
import { SearchFetchResearch } from "./searchFetchResearch";
import type { WebResearchProvider } from "./types";

export const ANTHROPIC_KEY_PLACEHOLDER = "your-anthropic-api-key";
export const APOLLO_KEY_PLACEHOLDER = "your-apollo-api-key";
/** Status reason used when live research cannot run (README "missing provider" behavior). */
export const SEARCH_NOT_CONFIGURED_REASON = "Live research needs ANTHROPIC_API_KEY (Claude web search)";

type Env = NodeJS.ProcessEnv;
type Mode = "fixture" | "none" | "claude";

type G = typeof globalThis & { __sdrProviderCache?: Map<string, unknown> };

function cache(): Map<string, unknown> {
  const g = globalThis as G;
  if (!g.__sdrProviderCache) g.__sdrProviderCache = new Map();
  return g.__sdrProviderCache;
}

function cached<T>(key: string, make: () => T): T {
  const c = cache();
  if (!c.has(key)) c.set(key, make());
  return c.get(key) as T;
}

/** Test helper: forget cached provider instances (e.g. after changing env in a test). */
export function resetProviderCache(): void {
  cache().clear();
}

function clean(v: string | undefined): string {
  return (v ?? "").trim();
}

/** Status label when ANTHROPIC_API_KEY is set but cannot be a key (Setup needed). Local wording; see malformedKeyLabel. */
export const MALFORMED_ANTHROPIC_KEY_LABEL = malformedKeyLabel("local");

/** A key is one run of printable ASCII: a wrapped or quoted-across-lines paste would break the auth header. */
const KEY_SHAPE = /^[\x21-\x7E]+$/;

/** ANTHROPIC_API_KEY set to something other than the placeholder, valid or not. */
function anthropicKeyValue(env: Env): string | null {
  const k = clean(env.ANTHROPIC_API_KEY);
  return k && k !== ANTHROPIC_KEY_PLACEHOLDER ? k : null;
}

/** The Anthropic key when it is a real value (not empty, not the .env.example placeholder, one printable line). */
function anthropicKey(env: Env): string | null {
  const k = anthropicKeyValue(env);
  return k && KEY_SHAPE.test(k) ? k : null;
}

/** ANTHROPIC_API_KEY is set but malformed (embedded whitespace, line breaks, NUL or non-ASCII characters). */
function anthropicKeyMalformed(env: Env): boolean {
  const k = anthropicKeyValue(env);
  return !!k && !KEY_SHAPE.test(k);
}

/** Model for live research: ANTHROPIC_MODEL when set, else the default. */
export function researchModel(env: Env = process.env): string {
  return clean(env.ANTHROPIC_MODEL) || DEFAULT_CLAUDE_MODEL;
}

function apolloConfigured(env: Env): boolean {
  const k = clean(env.APOLLO_API_KEY);
  return !!k && k !== APOLLO_KEY_PLACEHOLDER;
}

function searchMode(env: Env): Mode {
  const m = clean(env.SEARCH_PROVIDER).toLowerCase();
  if (m === "fixture") return "fixture";
  if (m === "none" || m === "off" || m === "disabled") return "none";
  return anthropicKey(env) ? "claude" : "none";
}

/** Live research provider, or null when it is unavailable (no ANTHROPIC_API_KEY and not fixture mode). */
export function getResearchProvider(env: NodeJS.ProcessEnv = process.env): WebResearchProvider | null {
  const mode = searchMode(env);
  if (mode === "fixture") {
    return cached("research|fixture", () => new SearchFetchResearch(new FixtureSearchProvider(), new FixtureFetcher(), FIXTURE_LABEL));
  }
  if (mode === "none") return null;
  const key = anthropicKey(env)!;
  const model = researchModel(env);
  // The signature hashes the key so the cache never holds it as a map key.
  return cached(`research|claude|${sha256(key).slice(0, 16)}|${model}`, () => new ClaudeWebResearch({ apiKey: key, model }));
}

/** What is configured, for the UI ("Setup needed") and run status reasons. Never exposes key values. */
export function getProviderStatus(env: NodeJS.ProcessEnv = process.env): ProviderStatus {
  const mode = searchMode(env);
  const hasKey = !!anthropicKey(env);
  const model = researchModel(env);
  const hosting = hostingFromEnv(env);
  let search: ProviderStatus["search"];
  if (mode === "fixture") {
    search = { provider: "fixture", configured: true, label: FIXTURE_LABEL, model: null };
  } else if (mode === "claude") {
    search = { provider: "claude", configured: true, label: `Claude web search · ${model}`, model };
  } else if (hasKey) {
    // Key present but SEARCH_PROVIDER=none turned live research off.
    search = { provider: "none", configured: false, label: "Off (SEARCH_PROVIDER=none)", model };
  } else if (anthropicKeyMalformed(env)) {
    // Never sent: the SDK would fail building the auth header (and the runtime's error quotes the header value).
    search = { provider: "none", configured: false, label: malformedKeyLabel(hosting), missing: "ANTHROPIC_API_KEY", model };
  } else {
    search = { provider: "none", configured: false, label: "Not configured", missing: "ANTHROPIC_API_KEY", model };
  }
  const apollo = apolloConfigured(env);
  const census = clean(env.GEOCODER).toLowerCase() === "census";
  const cb = clean(env.SDR_CALLBACK_NUMBER);
  const parsed = cb ? parsePhone(cb) : null;
  return {
    search,
    apollo: apollo ? { configured: true } : { configured: false, missing: "APOLLO_API_KEY" },
    geocoder: census ? { provider: "census", configured: true } : { provider: "none", configured: false },
    sdrName: clean(env.SDR_NAME) || "Nick",
    callbackNumber: cb ? (parsed ? parsed.display + (parsed.extension ? ` ext. ${parsed.extension}` : "") : cb) : null,
    // Only on Vercel (setup text says "Environment Variables, then redeploy"); absent locally, so the local response is unchanged.
    ...(hosting === "vercel" ? { hosting } : {}),
  };
}
