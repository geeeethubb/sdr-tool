import { appDb } from "@/lib/server";
import { HttpError, badRequest, handle, json, requestNow } from "@/lib/http";
import { MAX_IMPORT_BYTES, previewImport } from "@/lib/crm";
import type { ImportPreview } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/import/preview — multipart/form-data with field "file" (.xlsx or .csv) and, for a CSV, an optional
 * field "tab" naming the workbook tab it came from. Stores raw rows once and returns the mapping + proposed matches.
 */
export const POST = handle(async (req) => {
  const type = req.headers.get("content-type") ?? "";
  if (!/multipart\/form-data/i.test(type)) throw badRequest('Upload the file as multipart/form-data in a field named "file".');
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_IMPORT_BYTES + 1024 * 1024) throw new HttpError(413, "The file is larger than 20 MB. Export the tabs you need as CSV.", "too_large");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("Could not read the upload. Try again with a .xlsx or .csv file.");
  }
  const file = form.get("file");
  if (!file || typeof file === "string") throw badRequest('Choose a .xlsx or .csv file (field "file").');
  const tab = form.get("tab");
  const data = new Uint8Array(await file.arrayBuffer());
  const db = appDb();
  const preview = await previewImport(db, { fileName: file.name || "upload", data, tab: typeof tab === "string" ? tab : null }, requestNow(req));
  return json<ImportPreview>(preview);
});
