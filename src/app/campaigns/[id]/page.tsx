import type { Metadata } from "next";
import { CampaignDetail } from "@/components/campaigns/CampaignDetail";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign · SDR Workbench" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main className="app-main">
      <CampaignDetail campaignId={id} />
    </main>
  );
}
