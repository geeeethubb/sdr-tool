import type { Metadata } from "next";
import { BriefView } from "@/components/research/BriefView";

export const metadata: Metadata = { title: "Brief · SDR Workbench" };

export default async function BriefPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BriefView id={id} />;
}
