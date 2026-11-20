"use client";
/**
 * Campaigns tab: saved call lists with real counts. Campaigns are normally created from Add to campaign on a match
 * list, so an empty workspace shows the same data-derived first move as empty Calls (CallsStart: the eligible saved
 * research, else the held list, else Find plants) with creating an empty campaign behind a disclosure; once campaigns
 * exist the create form stays inline as a secondary action. A "Callbacks due" column appears when any campaign has
 * callbacks due now, each linking to that campaign's queue.
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Archive, Loader2, Plus } from "lucide-react";
import type { CallsStartView, CampaignSummary, CampaignView, CreateCampaignRequest } from "@/lib/api-types";
import { CAMPAIGN_NAME_MAX } from "@/lib/types";
import { api, useApi } from "@/lib/client/api";
import { CALLBACKS_DUE, CAMPAIGNS_EMPTY_SENTENCE, CREATE_EMPTY_CAMPAIGN, FIND_PLANTS, NO_CAMPAIGNS_YET } from "@/lib/client/vocabulary";
import { EmptyState, ErrorNotice, Pill, Spinner, useToast } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { CallsStart } from "@/components/calls/CallsStart";
import { callsStartModel } from "@/components/calls/start";
import { cleanCampaignName, lastActivityLabel } from "./messages";
import s from "./campaigns.module.css";

export function CampaignList() {
  const { data, error, loading, reload, mutate } = useApi<CampaignSummary[]>("/api/campaigns");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [toast, notify] = useToast();

  const create = async () => {
    const clean = cleanCampaignName(name);
    if (!clean || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const body: CreateCampaignRequest = { name: clean };
      const c = await api<CampaignView>("/api/campaigns", { method: "POST", json: body });
      const { members: _members, ...summary } = c;
      void _members;
      mutate((prev) => [summary, ...(prev ?? []).filter((x) => x.id !== c.id)]);
      setFreshId(c.id);
      setName("");
      notify(`Created ${c.name}`);
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  };

  const list = (data ?? []).slice().sort((a, b) => (a.status === b.status ? 0 : a.status === "active" ? -1 : 1));
  const empty = !!data && !list.length;
  // The start view is read only for the empty state (read-only; it never adds anything).
  const start = useApi<CallsStartView>(empty ? "/api/calls/start" : null);

  const createForm = (
    <form
      className={s.create}
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label htmlFor="new-campaign" className="sr-only">
        Campaign name
      </label>
      <input
        id="new-campaign"
        className="input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Campaign name"
        autoComplete="off"
        maxLength={CAMPAIGN_NAME_MAX}
      />
      <button type="submit" className="btn" disabled={creating || !cleanCampaignName(name)}>
        {creating ? <Loader2 size={ICON} className="spin" aria-hidden /> : <Plus size={ICON} aria-hidden />}
        New campaign
      </button>
    </form>
  );

  return (
    <main className="app-main">
      <div className={s.head}>
        <h1>Campaigns</h1>
        {data && !empty ? createForm : null}
        {createError ? <ErrorNotice error={`Not created: ${createError}`} onRetry={() => void create()} /> : null}
      </div>

      {error && !data ? <ErrorNotice error={error} onRetry={() => void reload()} /> : null}
      {(loading && !data) || (empty && !start.data && !start.error) ? <Spinner label="Loading campaigns" /> : null}
      {empty && (start.data || start.error) ? <CampaignsEmpty createForm={createForm} start={start.data ?? null} /> : null}
      {list.length ? <CampaignTable list={list} freshId={freshId} /> : null}
      {toast}
    </main>
  );
}

/** Presentational campaigns table (no fetching). The Callbacks due column shows only when a campaign has any. */
export function CampaignTable({ list, freshId = null, now }: { list: CampaignSummary[]; freshId?: string | null; now?: Date }) {
  const anyDue = list.some((c) => (c.dueCallbackCount ?? 0) > 0);
  return (
    <table className={`table ${s.ctable}`}>
      <thead>
        <tr>
          <th scope="col">Campaign</th>
          {anyDue ? (
            <th scope="col" className={s.num}>
              {CALLBACKS_DUE}
            </th>
          ) : null}
          <th scope="col" className={s.num}>
            Members
          </th>
          <th scope="col" className={s.num}>
            Callable
          </th>
          <th scope="col" className={s.num}>
            Attempts
          </th>
          <th scope="col">Last activity</th>
        </tr>
      </thead>
      <tbody>
        {list.map((c) => {
          const due = c.dueCallbackCount ?? 0;
          return (
            <tr key={c.id} className={c.id === freshId ? s.fresh : undefined}>
              <td>
                <Link href={`/campaigns/${c.id}`} className={s.cname}>
                  {c.name}
                  <span className="sr-only"> — open call queue</span>
                </Link>
                {c.status === "archived" ? (
                  <>
                    {" "}
                    <Pill icon={Archive}>Archived</Pill>
                  </>
                ) : null}
                {c.description ? <span className={s.cdesc}>{c.description}</span> : null}
              </td>
              {anyDue ? (
                <td className={s.num} data-label={CALLBACKS_DUE}>
                  {due > 0 ? (
                    <Link href={`/campaigns/${encodeURIComponent(c.id)}`} data-field="callbacks-due" className={s.dueLink}>
                      {due}
                      <span className="sr-only"> {CALLBACKS_DUE.toLowerCase()} in {c.name}</span>
                    </Link>
                  ) : null}
                </td>
              ) : null}
              <td className={s.num} data-label="Members">
                {c.memberCount}
              </td>
              <td className={s.num} data-label="Callable">
                {c.callableCount}
              </td>
              <td className={s.num} data-label="Attempts">
                {c.attemptCount}
              </td>
              <td className="tnum" data-label="Last activity">
                {c.lastActivityAt ? (
                  <time dateTime={c.lastActivityAt} title={c.lastActivityAt}>
                    {lastActivityLabel(c.lastActivityAt, now)}
                  </time>
                ) : (
                  <span className="faint">No calls yet</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * No campaigns yet (K15): the same first move as empty Calls, from the saved research in scope, with the sentence
 * "Select facilities on a list, then choose Add to campaign." An empty campaign can still be created on demand.
 * Without the start view (not loaded or unavailable) it offers Find plants.
 */
export function CampaignsEmpty({ createForm, start = null }: { createForm?: ReactNode; start?: CallsStartView | null }) {
  const disclosure = createForm ? (
    <details className={`disclosure ${s.emptyCreate}`}>
      <summary>{CREATE_EMPTY_CAMPAIGN}</summary>
      <div className="disclosure-body">{createForm}</div>
    </details>
  ) : null;
  const model = start ? callsStartModel({ surface: "campaigns", queue: null, scopeId: null, campaigns: [], start }) : null;
  if (model) {
    return (
      <div className={s.emptyBlock}>
        <CallsStart model={model} from={null}>
          {disclosure}
        </CallsStart>
      </div>
    );
  }
  return (
    <div className={s.emptyBlock}>
      <EmptyState
        title={NO_CAMPAIGNS_YET}
        state="no_research"
        action={
          <Link href="/research#find-similar" className="btn btn-primary">
            {FIND_PLANTS}
          </Link>
        }
      >
        {CAMPAIGNS_EMPTY_SENTENCE}
      </EmptyState>
      {disclosure}
    </div>
  );
}
