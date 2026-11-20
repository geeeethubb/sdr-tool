// Pure helpers for scripts/live-batch.mjs (unit-tested in tests/ui-scripts-live-verify.test.ts).

/**
 * Server environment for verify:live: only the Anthropic key (and an optional model). ANTHROPIC_BASE_URL and
 * ANTHROPIC_AUTH_TOKEN are "" rather than null: Next.js fills an undefined variable from .env.local (which may point
 * at the local mock), while the Anthropic SDK treats "" as unset — so the real key only ever goes to
 * https://api.anthropic.com.
 */
export function liveServerEnv({ key, model }) {
  return {
    ANTHROPIC_API_KEY: key,
    ANTHROPIC_MODEL: model ?? "", // "" → documented default model
    ANTHROPIC_BASE_URL: "",
    ANTHROPIC_AUTH_TOKEN: "",
    SEARCH_PROVIDER: "",
    APOLLO_API_KEY: "",
    SDR_ALLOW_CLOCK_OVERRIDE: null,
  };
}

/**
 * Split a discovery's results by provenance. Discovery also lists saved public research already loaded for the
 * territory (provenance "saved"); only matches qualified by this live search (provenance "live") prove that live
 * research produced a cited match. The example is a live match with a sourced address and what-happens line when
 * there is one, else the first live match, else null (never a saved record).
 */
export function splitMatches(results) {
  const all = Array.isArray(results) ? results : [];
  const live = all.filter((r) => r?.provenance === "live");
  const cited = live.find((r) => r.addressClaim?.source?.url && r.whatHappens?.source?.url) ?? live[0] ?? null;
  return { total: all.length, live: live.length, saved: all.length - live.length, cited };
}

/** "qualified facilities: 3 (1 from this live search, 2 saved)". */
export function qualifiedLine(split) {
  return `qualified facilities: ${split.total} (${split.live} from this live search, ${split.saved} saved)`;
}
