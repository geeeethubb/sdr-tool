/**
 * WebResearchProvider built from a per-query SearchProvider and a PageFetcher. Used for the labeled fixture corpus
 * (SEARCH_PROVIDER=fixture) and for tests, so the orchestrators run the same code path as with Claude.
 * It runs the job's planned queries exactly, then reads the pages the orchestrator's `selectPages` picks
 * (default: seed URLs, then the best-ranked results) up to `maxFetches`. With a soft deadline (`deadlineAt`) it starts
 * no search or page read after that time and cuts one in flight there, returning what it gathered as an interrupted
 * (Retry) outcome.
 */
import {
  ProviderError,
  type FetchedPage,
  type PageFetcher,
  type ResearchFetchRecord,
  type ResearchSearchRecord,
  type SearchHit,
  type SearchProvider,
  type WebResearchJob,
  type WebResearchOutcome,
  type WebResearchProvider,
} from "./types";

function urlKey(u: string): string {
  return u.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
}

function domainOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function excluded(url: string, domains: string[]): boolean {
  const d = domainOf(url);
  return !!d && domains.some((x) => d === x.toLowerCase() || d.endsWith(`.${x.toLowerCase()}`));
}

const TIME_LIMIT = "Time limit reached before research finished";
const MAX_TIMER_MS = 2_147_483_647;

/** The caller's signal, also aborted at the soft deadline (when there is one). */
function deadlineSignal(outer: AbortSignal | undefined, deadlineAt: number | null): { signal: AbortSignal | undefined; done: () => void } {
  if (deadlineAt === null) return { signal: outer, done: () => {} };
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(outer?.reason);
  if (outer?.aborted) ctrl.abort(outer.reason);
  else outer?.addEventListener("abort", onAbort, { once: true });
  const ms = deadlineAt - Date.now();
  const timer = ms <= MAX_TIMER_MS ? setTimeout(() => ctrl.abort(new Error(TIME_LIMIT)), Math.max(0, ms)) : null;
  (timer as { unref?: () => void } | null)?.unref?.();
  return {
    signal: ctrl.signal,
    done: () => {
      if (timer) clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    },
  };
}

export class SearchFetchResearch implements WebResearchProvider {
  readonly name = "fixture" as const;

  constructor(
    private readonly search: SearchProvider,
    private readonly fetcher: PageFetcher,
    readonly label: string,
  ) {}

  async research(
    job: WebResearchJob,
    opts: { signal?: AbortSignal; log?: (message: string) => void; deadlineAt?: number } = {},
  ): Promise<WebResearchOutcome> {
    const log = opts.log ?? (() => {});
    const deadlineAt = typeof opts.deadlineAt === "number" && Number.isFinite(opts.deadlineAt) ? opts.deadlineAt : null;
    const pastDeadline = () => deadlineAt !== null && Date.now() >= deadlineAt;
    const searches: ResearchSearchRecord[] = [];
    const fetches: ResearchFetchRecord[] = [];
    const hits: SearchHit[] = [];
    const documents: FetchedPage[] = [];
    let interruption: ProviderError | null = null;
    const timeLimit = () => new ProviderError(searches.some((s) => s.ok) ? `${TIME_LIMIT} — partial results saved` : `${TIME_LIMIT} — retry`, "timeout");
    const cut = deadlineSignal(opts.signal, deadlineAt);

    try {
      for (const q of job.queries.slice(0, Math.max(1, job.maxSearches))) {
        if (opts.signal?.aborted) break;
        if (pastDeadline()) {
          interruption = timeLimit();
          break;
        }
        try {
          const res = await this.search.search(q, { count: 10, signal: cut.signal });
          searches.push({ query: q, ok: true, errorCode: null, resultCount: res.length });
          hits.push(...res.map((h) => ({ ...h, query: h.query || q })));
          log(`Searched “${q}”: ${res.length} result${res.length === 1 ? "" : "s"}`);
        } catch (e) {
          if (pastDeadline() && !opts.signal?.aborted) {
            interruption = timeLimit(); // the soft deadline cut this search
            break;
          }
          if (!(e instanceof ProviderError)) throw e;
          if (!searches.some((s) => s.ok)) throw e;
          interruption = e;
          break;
        }
      }
      if (!searches.some((s) => s.ok)) {
        throw interruption ?? new ProviderError("No web search ran, so there is no live evidence to save — retry", "no_search");
      }

      const picked = job.selectPages
        ? job.selectPages(hits)
        : [...job.seedUrls, ...[...hits].sort((a, b) => a.rank - b.rank).map((h) => h.url)];
      const seen = new Set<string>();
      for (const url of picked) {
        if (fetches.length >= Math.max(job.maxFetches, job.seedUrls.length)) break;
        if (opts.signal?.aborted || interruption) break;
        if (pastDeadline()) {
          interruption = timeLimit();
          break;
        }
        const k = urlKey(url);
        if (seen.has(k) || excluded(url, job.excludeDomains)) continue;
        seen.add(k);
        try {
          const page = await this.fetcher.fetch(url, { signal: cut.signal });
          fetches.push({ url, ok: true, errorCode: null });
          documents.push({ ...page, origin: page.origin ?? "page" });
        } catch (e) {
          if (pastDeadline() && !opts.signal?.aborted) {
            interruption = timeLimit(); // the soft deadline cut this read: not the page's fault
            break;
          }
          const code = e instanceof ProviderError ? e.kind : "unreadable";
          fetches.push({ url, ok: false, errorCode: code });
          log(`Could not read ${url}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      cut.done();
    }

    return {
      provider: "fixture",
      model: null,
      searches,
      fetches,
      hits,
      documents,
      claims: [],
      toolErrors: [],
      interruption,
      stopReason: "end_turn",
      requests: searches.length,
      usage: { inputTokens: 0, outputTokens: 0, webSearchRequests: searches.length, webFetchRequests: fetches.length },
    };
  }
}
