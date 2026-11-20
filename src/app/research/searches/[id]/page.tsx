import type { Metadata } from "next";
import { SavedSearchView } from "@/components/research/SavedSearchView";
import { appDb } from "@/lib/server";

type Props = { params: Promise<{ id: string }> };

/** The tab title is the search's own stored name (never a territory literal); "Matches" when it cannot be read. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  try {
    const row = appDb().prepare("SELECT name FROM saved_searches WHERE id = ?").get(id) as { name?: string } | undefined;
    const name = row?.name?.replace(/\s+/g, " ").trim();
    if (name) return { title: `${name} · SDR Workbench` };
  } catch {
    /* unreadable workspace: the neutral title below */
  }
  return { title: "Matches · SDR Workbench" };
}

export default async function SavedSearchPage({ params }: Props) {
  const { id } = await params;
  return <SavedSearchView id={id} />;
}
