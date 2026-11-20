/**
 * Where the workbench runs, and the setup wording that depends on it (docs/vercel/DESIGN.md §4). Pure: no imports, no
 * environment reads except in `hostingFromEnv`, so client components can use the text helpers.
 *
 * - "local": this computer. Configuration lives in `.env.local`; a change takes effect after restarting the app.
 * - "vercel": a Vercel deployment (Vercel sets VERCEL=1). Configuration lives in the Vercel project's environment
 *   variables; a change takes effect after a redeploy.
 *
 * The browser cannot read VERCEL, so the server tells it: `ProviderStatus.hosting` is "vercel" on Vercel and absent
 * locally (GET /api/settings/providers and the workspace header). It is a name only — never a value from the
 * environment.
 */

export type Hosting = "vercel" | "local";

/** Server-side only: "vercel" when the VERCEL system variable is set (as the database driver also judges it). */
export function hostingFromEnv(env: Record<string, string | undefined>): Hosting {
  return env.VERCEL ? "vercel" : "local";
}

/**
 * True when saved work is temporary: on Vercel without Turso the database is a file in the instance's /tmp, lost when
 * the instance stops. Mirrors `storageMode(env) === "temporary"` in src/lib/db (tests/vercel-config.test.ts checks
 * every combination), without importing the database module, so the root layout stays free of Node-only imports.
 */
export function storageIsTemporary(env: Record<string, string | undefined>): boolean {
  return !env.TURSO_DATABASE_URL && !!env.VERCEL;
}

/** The notice shown on every page while storage is temporary (StorageNotice). Names only, never values. */
export const TEMPORARY_STORAGE_NOTICE =
  "Storage is temporary — data on this deployment is lost when the server restarts. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.";

/** `hosting` from a server response; anything else (missing, older server) is local. */
export function hostingOf(v: { hosting?: Hosting | null } | null | undefined): Hosting {
  return v?.hosting === "vercel" ? "vercel" : "local";
}

/** The Vercel dashboard page that holds the project's environment variables. */
export const VERCEL_ENV_SETTINGS = "Vercel → Project → Settings → Environment Variables";

/** Where configuration lives: ".env.local" locally, the Vercel project's Environment Variables page on Vercel. */
export function envPlace(hosting: Hosting): string {
  return hosting === "vercel" ? VERCEL_ENV_SETTINGS : ".env.local";
}

/** How a configuration change takes effect: "restart the app" locally, "redeploy" on Vercel. */
export function applyStep(hosting: Hosting): string {
  return hosting === "vercel" ? "redeploy" : "restart the app";
}

/**
 * "Add ANTHROPIC_API_KEY to .env.local, then restart the app" (local) or
 * "Add ANTHROPIC_API_KEY in Vercel → Project → Settings → Environment Variables, then redeploy" (Vercel).
 */
export function addEnvAction(envVar: string, hosting: Hosting = "local"): string {
  return hosting === "vercel" ? `Add ${envVar} in ${VERCEL_ENV_SETTINGS}, then redeploy` : `Add ${envVar} to .env.local, then restart the app`;
}

/** "Remove SEARCH_PROVIDER=none from .env.local, then restart the app" (or from the Vercel project, then redeploy). */
export function removeSearchOffAction(hosting: Hosting = "local"): string {
  return `Remove SEARCH_PROVIDER=none from ${envPlace(hosting)}, then ${applyStep(hosting)}`;
}

/** "Set GEOCODER=census in .env.local, then restart the app." (or in the Vercel project, then redeploy). */
export function geocoderAction(hosting: Hosting = "local"): string {
  return `Set GEOCODER=census in ${envPlace(hosting)}, then ${applyStep(hosting)}.`;
}

/** "Model in use: m. ANTHROPIC_MODEL in .env.local overrides it." */
export function modelOverrideNote(model: string, hosting: Hosting = "local"): string {
  return `Model in use: ${model}. ANTHROPIC_MODEL in ${envPlace(hosting)} overrides it.`;
}

/** "Fix this, restart the app, then retry from Research." (Vercel: "Fix this, redeploy, then retry from Research.") */
export function fixThenRetryNote(hosting: Hosting = "local"): string {
  return `Fix this, ${applyStep(hosting)}, then retry from Research.`;
}

/** Setup error when Anthropic rejects the key (run status, last setup error). */
export function rejectedKeyMessage(hosting: Hosting = "local"): string {
  return `Anthropic rejected ANTHROPIC_API_KEY — check the key in ${envPlace(hosting)}`;
}

/** Status label when ANTHROPIC_API_KEY is set but cannot be a key (line breaks, inner spaces, non-ASCII). */
export function malformedKeyLabel(hosting: Hosting = "local"): string {
  return `ANTHROPIC_API_KEY contains spaces, line breaks or non-ASCII characters — paste the key on one line in ${envPlace(hosting)}`;
}

/* ------------------------------------------------------------------ */
/* CRM import upload cap                                               */
/* ------------------------------------------------------------------ */

const MB = 1024 * 1024;

/** Local cap (the same value as MAX_IMPORT_BYTES in src/lib/crm/import.ts). */
export const LOCAL_IMPORT_MAX_BYTES = 20 * MB;

/** Vercel cap: Vercel refuses function request bodies over 4.5 MB, so files over 4 MB are refused before upload. */
export const VERCEL_IMPORT_MAX_BYTES = 4 * MB;

/** Multipart framing allowed on top of the file in the Content-Length pre-check. */
const MULTIPART_SLACK_BYTES: Record<Hosting, number> = { local: MB, vercel: 64 * 1024 };

export function importMaxBytes(hosting: Hosting): number {
  return hosting === "vercel" ? VERCEL_IMPORT_MAX_BYTES : LOCAL_IMPORT_MAX_BYTES;
}

/** Largest Content-Length the import route reads before refusing the upload (file cap + multipart framing). */
export function importMaxRequestBytes(hosting: Hosting): number {
  return importMaxBytes(hosting) + MULTIPART_SLACK_BYTES[hosting];
}

/** The 413 message for an upload over the cap (the local text is unchanged). */
export function importTooLargeMessage(hosting: Hosting): string {
  return hosting === "vercel"
    ? "The file is larger than 4 MB, the upload limit on this deployment. Export the tabs you need as CSV files and import them one at a time."
    : "The file is larger than 20 MB. Export the tabs you need as CSV.";
}

/**
 * Pre-upload check in the browser: on Vercel a file over 4 MB is refused before it is sent (Vercel would reject the
 * request body anyway). Locally the server checks, as before: null.
 */
export function importSizeError(size: number, hosting: Hosting): string | null {
  if (hosting !== "vercel") return null;
  return size > VERCEL_IMPORT_MAX_BYTES ? importTooLargeMessage("vercel") : null;
}

/** The CRM import lead line (Settings → CRM import): where uploaded rows go, and the cap on Vercel. */
export function importLeadText(hosting: Hosting): string {
  return hosting === "vercel"
    ? "Up to 4 MB per file on this deployment; for a larger workbook, export the tabs you need as CSV files. Rows go into this deployment's database and never into search queries."
    : "Files stay on this computer: rows go into the local database and never into search queries.";
}

/**
 * A failed import preview in words. A 413 without the app's JSON error code is Vercel refusing the request body
 * itself (over 4.5 MB): say so plainly instead of "Request failed (413)".
 */
export function importErrorText(err: unknown): string {
  const e = err as { status?: unknown; code?: unknown } | null;
  if (e && typeof e === "object" && e.status === 413 && !e.code) return importTooLargeMessage("vercel");
  return err instanceof Error ? err.message : String(err);
}
