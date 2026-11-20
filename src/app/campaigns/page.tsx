import type { Metadata } from "next";
import { CampaignList } from "@/components/campaigns/CampaignList";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaigns · SDR Workbench" };

export default function CampaignsPage() {
  return <CampaignList />;
}
