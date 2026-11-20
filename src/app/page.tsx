import { redirect } from "next/navigation";
import { appDb } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Fresh workspace opens Research (Run first research batch); returning users land on Calls. */
export default function Home() {
  const db = appDb();
  const b = db.prepare(`SELECT launched_at FROM batches WHERE kind = 'first_batch'`).get() as { launched_at: string | null } | undefined;
  redirect(b?.launched_at ? "/calls" : "/research");
}
