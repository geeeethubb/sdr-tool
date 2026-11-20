import type { Metadata } from "next";
import { PilotMetrics } from "@/components/calls/PilotMetrics";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pilot metrics · SDR Workbench" };

export default function MetricsPage() {
  return <PilotMetrics />;
}
