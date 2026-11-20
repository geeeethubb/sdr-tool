import type { Metadata } from "next";
import { CallWorkbench } from "@/components/calls/CallWorkbench";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Calls · SDR Workbench" };

export default function CallsPage() {
  return (
    <main className="app-main">
      <CallWorkbench campaignId={null} />
    </main>
  );
}
