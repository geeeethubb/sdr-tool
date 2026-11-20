import { handle, json } from "@/lib/http";
import { appDb } from "@/lib/server";
import { providerStatusFor } from "@/lib/batch/setupStatus";
import type { ProviderStatus } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/settings/providers -> ProviderStatus: what is configured (never key values), plus the last setup problem a
 * live research run hit with the current key/model (`search.lastSetupError`, e.g. web search turned off).
 */
export const GET = handle(async () => json<ProviderStatus>(providerStatusFor(appDb())));
