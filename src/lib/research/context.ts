/** Contract for research orchestrators (company research + discovery), called by the run executor. */
import type { RunMode, RunStatus, TerritoryConfig, DiscoveryCriteria } from "../types";
import type { Geocoder, WebResearchProvider } from "./types";

export interface ResearchContext {
  runId: string;
  /**
   * Live web research (Claude Messages API + hosted web search/fetch) or the labeled fixture corpus.
   * null => no ANTHROPIC_API_KEY: use saved research and leave live work pending (Setup needed).
   */
  research: WebResearchProvider | null;
  geocoder: Geocoder | null;
  territory: TerritoryConfig;
  now: Date;
  log: (message: string) => void;
  signal?: AbortSignal;
  /**
   * Soft deadline (epoch ms) a little before the run's hard time limit: the provider stops starting new requests and
   * cuts an in-flight one at this point, returning partial results instead of losing them to the hard abort.
   */
  deadlineAt?: number;
}

export interface RunSourceRef {
  sourceId: string;
  role: "result" | "fetched" | "seed" | "saved";
  query: string | null;
  rank: number | null;
}

export interface CompanyResearchResult {
  /**
   * succeeded: live/fixture brief ready · needs_selection: several sites, Nick picks one ·
   * pending: no provider or a setup problem (Setup needed), saved brief shown (if any) · partial: brief built but key
   * facts missing · failed: transient provider error, skipped search or interrupted job (Retry; saved brief and any
   * partial live results kept).
   */
  status: Extract<RunStatus, "succeeded" | "partial" | "needs_selection" | "pending" | "failed">;
  mode: RunMode;
  briefId: string | null;
  queries: string[];
  statusReason: string | null;
  sources: RunSourceRef[];
  /** true when the brief has enough verified operating evidence to seed a discovery search. */
  sufficientForDiscovery: boolean;
  error?: string;
}

export interface DiscoveryResult {
  /**
   * succeeded: live/fixture search and qualification pass done (count may be 0) · partial: saved records searched,
   * live web search pending · pending: nothing could be searched yet or a setup problem · blocked: reference brief
   * lacks evidence · failed: transient error, skipped search or interrupted job (partial results kept).
   */
  status: Extract<RunStatus, "succeeded" | "partial" | "pending" | "blocked" | "failed">;
  mode: RunMode;
  savedSearchId: string | null;
  queries: string[];
  criteria: DiscoveryCriteria | null;
  resultCount: number;
  statusReason: string | null;
  sources: RunSourceRef[];
  error?: string;
}
