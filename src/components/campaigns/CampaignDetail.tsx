"use client";
/**
 * One campaign: the same Calls workbench scoped to its members, plus a Members view (reorder / remove).
 * ?view=members selects the Members view so reload keeps it. The Members view's way back to research names the
 * search most members came from ("Add more from <search>"), else the top saved list from the Calls start view.
 */
import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { CallsStartView, CampaignView } from "@/lib/api-types";
import { useApi } from "@/lib/client/api";
import { ALL_CAMPAIGNS, CAMPAIGN_NOT_FOUND, addMoreFromLabel } from "@/lib/client/vocabulary";
import { EmptyState, ErrorNotice, Spinner } from "@/components/ui";
import { ICON, Icons } from "@/components/ui/icons";
import { CallWorkbench } from "@/components/calls/CallWorkbench";
import { updateSearch } from "@/components/calls/browser";
import { addMoreTarget } from "@/components/calls/start";
import { CampaignMembers } from "./CampaignMembers";
import { ADD_FROM_RESEARCH } from "./messages";
import s from "./campaigns.module.css";

export function CampaignDetail({ campaignId }: { campaignId: string }) {
  return (
    <Suspense fallback={<Spinner label="Loading campaign" />}>
      <Detail campaignId={campaignId} />
    </Suspense>
  );
}

/** Members' way back to research: "Add more from <search>", else the top saved list, else Add from Research. */
export function membersBackLink(campaign: Pick<CampaignView, "members">, start: Pick<CallsStartView, "sources"> | null): { label: string; href: string } {
  return addMoreTarget(campaign.members, start, { addMoreFrom: addMoreFromLabel, fallback: ADD_FROM_RESEARCH });
}

/**
 * The Members view's header link back to research. Hidden until the campaign has members: an empty campaign's
 * Members view offers that one next action in its empty state instead, so the screen never shows two buttons to the
 * same place.
 */
export function MembersToolbar({ campaign, start = null }: { campaign: Pick<CampaignView, "members"> | null; start?: Pick<CallsStartView, "sources"> | null }) {
  if (!campaign?.members.length) return null;
  const back = membersBackLink(campaign, start);
  return (
    <div className="toolbar">
      <Link href={back.href} className="btn" data-action="add-more">
        {back.label}
      </Link>
    </div>
  );
}

/** Campaign not found: the page-level composition with the way back to Campaigns. */
export function CampaignNotFound() {
  return (
    <EmptyState
      title={CAMPAIGN_NOT_FOUND}
      state="not_found"
      action={
        <Link href="/campaigns" className="btn btn-primary">
          {ALL_CAMPAIGNS}
        </Link>
      }
    />
  );
}

function Detail({ campaignId }: { campaignId: string }) {
  const sp = useSearchParams();
  const view = sp.get("view") === "members" ? "members" : "calls";
  const camp = useApi<CampaignView>(`/api/campaigns/${encodeURIComponent(campaignId)}`);
  // The start view only when the members name no source search (read-only).
  const needStart = view === "members" && !!camp.data && !camp.data.members.some((m) => m.addedFromSearch);
  const start = useApi<CallsStartView>(needStart ? "/api/calls/start" : null);

  const back = (
    <Link href="/campaigns" className={s.back}>
      <Icons.back size={ICON} aria-hidden /> Campaigns
    </Link>
  );

  if (camp.error?.status === 404) {
    return (
      <div className={s.head}>
        {back}
        <h1>Campaign</h1>
        <CampaignNotFound />
      </div>
    );
  }

  const toggle = (
    <div className={s.viewToggle} role="group" aria-label="Campaign view">
      <button type="button" aria-pressed={view === "calls"} onClick={() => updateSearch({ view: null }, "replace")}>
        Calls
      </button>
      <button type="button" aria-pressed={view === "members"} onClick={() => updateSearch({ view: "members" }, "replace")}>
        Members
        {camp.data ? <span className={s.count}>{camp.data.memberCount}</span> : null}
      </button>
    </div>
  );
  const title = camp.data?.name ?? "Campaign";

  if (view === "calls") {
    return (
      <>
        {camp.error && !camp.data ? <ErrorNotice error={camp.error} onRetry={() => void camp.reload()} /> : null}
        <CallWorkbench campaignId={campaignId} title={title} headerSlot={toggle} kicker={back} memberCount={camp.data?.memberCount ?? null} />
      </>
    );
  }

  return (
    <>
      <div className={s.head}>
        {back}
        <div className={s.titleRow}>
          <h1>{title}</h1>
          {toggle}
        </div>
        <MembersToolbar campaign={camp.data ?? null} start={start.data ?? null} />
      </div>
      {camp.error && !camp.data ? <ErrorNotice error={camp.error} onRetry={() => void camp.reload()} /> : null}
      {camp.loading && !camp.data ? <Spinner label="Loading members" /> : null}
      {camp.data ? <CampaignMembers campaign={camp.data} onChange={(v) => camp.mutate(v)} start={start.data ?? null} /> : null}
    </>
  );
}
