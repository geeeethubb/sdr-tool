import type { Metadata } from "next";
import { WorkflowPage } from "@/components/workflow/WorkflowPage";
import { backLabel, safeFrom } from "@/components/workflow/guideNav";
import { hostingFromEnv } from "@/lib/hosting";
import { readWorkflowWorkspace } from "./workspace";

export const metadata: Metadata = { title: "Workflow · SDR Workbench" };

/** Reads the workspace on every request: step 1 of the Quick start follows the state of the reference research. */
export const dynamic = "force-dynamic";

/**
 * Permanent Workflow tab: the illustrated Quick start, then the SDR operating guide. Contextual help links arrive as
 * /workflow?from=<where the rep was>#<chapter>; `from` is honored only when it is an internal app path.
 */
export default async function Workflow({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.from) ? sp.from[0] : sp.from;
  const from = safeFrom(raw);
  const ws = readWorkflowWorkspace();
  const back = from ? { href: from, label: backLabel(from, ws.names) } : null;
  // "vercel" or "local" (a name only, never a value): the guide's CRM import step says where imported rows are stored.
  return <WorkflowPage research={ws.research} back={back} sdrName={ws.sdrName} territoryName={ws.territoryName} hosting={hostingFromEnv(process.env)} />;
}
