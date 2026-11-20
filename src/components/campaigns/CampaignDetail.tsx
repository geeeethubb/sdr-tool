"use client";
/**
 * One campaign: the same Calls workbench scoped to its members, plus a Members view (reorder / remove).
 * ?view=members selects the Members view so reload keeps it.
 */
import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import type { CampaignView } from "@/lib/api-types";
import { useApi } from "@/lib/client/api";
import { EmptyState, ErrorNotice, Spinner } from "@/components/ui";
import { CallWorkbench } from "@/components/calls/CallWorkbench";
import { updateSearch } from "@/components/calls/browser";
import { CampaignMembers } from "./CampaignMembers";
import s from "./campaigns.module.css";

export function CampaignDetail({ campaignId }: { campaignId: string }) {
  return (
    <Suspense fallback={<Spinner label="Loading campaign" />}>
      <Detail campaignId={campaignId} />
    </Suspense>
  );
}

/**
 * The Members view's header link back to Research. Hidden until the campaign has members: an empty campaign's
 * Members view offers that one next action in its empty state instead, so the screen never shows two buttons to the
 * same place.
 */
export function MembersToolbar({ campaign }: { campaign: Pick<CampaignView, "members"> | null }) {
  if (!campaign?.members.length) return null;
  return (
    <div className="toolbar">
      <Link href="/research" className="btn">
        Add from Research
      </Link>
    </div>
  );
}

function Detail({ campaignId }: { campaignId: string }) {
  const sp = useSearchParams();
  const view = sp.get("view") === "members" ? "members" : "calls";
  const camp = useApi<CampaignView>(`/api/campaigns/${encodeURIComponent(campaignId)}`);

  const back = (
    <Link href="/campaigns" className={s.back}>
      <ChevronLeft size={15} aria-hidden /> Campaigns
    </Link>
  );

  if (camp.error?.status === 404) {
    return (
      <div className={s.head}>
        {back}
        <EmptyState
          action={
            <Link href="/campaigns" className="btn">
              All campaigns
            </Link>
          }
        >
          Campaign not found
        </EmptyState>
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
        <MembersToolbar campaign={camp.data ?? null} />
      </div>
      {camp.error && !camp.data ? <ErrorNotice error={camp.error} onRetry={() => void camp.reload()} /> : null}
      {camp.loading && !camp.data ? <Spinner label="Loading members" /> : null}
      {camp.data ? <CampaignMembers campaign={camp.data} onChange={(v) => camp.mutate(v)} /> : null}
    </>
  );
}
