import type { Metadata } from "next";
import { SavedSearchView } from "@/components/research/SavedSearchView";

export const metadata: Metadata = { title: "East Bay matches · SDR Workbench" };

export default async function SavedSearchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SavedSearchView id={id} />;
}
