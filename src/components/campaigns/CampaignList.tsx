"use client";
/**
 * Campaigns tab: saved call lists with real counts. Campaigns are normally created from Add to campaign in
 * Research, so an empty workspace shows one next action (Find facilities in Research) with creating an empty
 * campaign behind a disclosure; once campaigns exist the create form stays inline as a secondary action.
 */
import Link from "next/link";
import { useState } from "react";
import { Archive, Loader2, Plus } from "lucide-react";
import type { CampaignSummary, CampaignView, CreateCampaignRequest } from "@/lib/api-types";
import { api, useApi } from "@/lib/client/api";
import { EmptyState, ErrorNotice, Pill, Spinner, useToast } from "@/components/ui";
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
        maxLength={120}
      />
      <button type="submit" className="btn" disabled={creating || !cleanCampaignName(name)}>
        {creating ? <Loader2 size={16} className="spin" aria-hidden /> : <Plus size={16} aria-hidden />}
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
      {loading && !data ? <Spinner label="Loading campaigns" /> : null}
      {empty ? <CampaignsEmpty createForm={createForm} /> : null}
      {list.length ? (
        <table className={`table ${s.ctable}`}>
          <thead>
            <tr>
              <th scope="col">Campaign</th>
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
            {list.map((c) => (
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
                      {lastActivityLabel(c.lastActivityAt)}
                    </time>
                  ) : (
                    <span className="faint">No calls yet</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {toast}
    </main>
  );
}

/**
 * No campaigns yet: one next action. A campaign is normally created while adding selected facilities in Research;
 * an empty one can still be created on demand.
 */
export function CampaignsEmpty({ createForm }: { createForm?: React.ReactNode }) {
  return (
    <div className={s.emptyBlock}>
      <EmptyState
        action={
          <Link href="/research" className="btn btn-primary">
            Find facilities in Research
          </Link>
        }
      >
        <span className="empty-title">No campaigns yet</span>
        <br />
        <span className="small">Select facilities on a match list in Research, then choose Add to campaign.</span>
      </EmptyState>
      {createForm ? (
        <details className="disclosure">
          <summary>Create an empty campaign</summary>
          <div className="disclosure-body">{createForm}</div>
        </details>
      ) : null}
    </div>
  );
}
