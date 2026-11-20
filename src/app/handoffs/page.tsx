import type { Metadata } from "next";
import { HandoffList } from "@/components/handoff/HandoffList";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Handoffs · SDR Workbench" };

export default function HandoffsPage() {
  return <HandoffList />;
}
