import type { Metadata } from "next";
import { HandoffEditor } from "@/components/handoff/HandoffEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Handoff · SDR Workbench" };

export default async function HandoffPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HandoffEditor handoffId={id} />;
}
