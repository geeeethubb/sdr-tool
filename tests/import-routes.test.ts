/** Route wiring for CRM import: multipart upload, tab field, commit body validation, idempotent re-commit. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "@/lib/db";

const h = vi.hoisted(() => ({ db: null as unknown as import("@/lib/db").DB }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ appDb: () => h.db }));
vi.mock("@/lib/research/territory", () => ({
  getActiveTerritory: () => {
    throw new Error("no territory in this test");
  },
  applyTerritory: async () => null,
}));

import * as previewRoute from "@/app/api/import/preview/route";
import * as commitRoute from "@/app/api/import/[id]/commit/route";
import type { ImportCommitResult, ImportPreview } from "@/lib/api-types";

let file: string;

beforeEach(() => {
  file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  h.db = openDb(file);
});

afterEach(() => {
  h.db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
});

const noParams = { params: Promise.resolve({}) };

function upload(name: string, content: string, tab?: string): Request {
  const form = new FormData();
  form.append("file", new Blob([content]), name);
  if (tab) form.append("tab", tab);
  return new Request("http://localhost/api/import/preview", { method: "POST", body: form });
}

describe("POST /api/import/preview", () => {
  it("previews a CSV upload with the tab field and commits it", async () => {
    const csv = "Customer,Account Owner\r\nNorth Pier Roasters,Rep One\r\n";
    const res = await previewRoute.POST(upload("export.csv", csv, "Customer sites"), noParams);
    expect(res.status).toBe(200);
    const p = (await res.json()) as ImportPreview;
    expect(p.fileName).toBe("export.csv");
    expect(p.tabs[0]).toMatchObject({ tab: "customer_sites", rowCount: 1, newRows: 1 });
    expect(p.matches[0]).toMatchObject({ status: "unmatched", label: "North Pier Roasters" });

    const commit = await commitRoute.POST(
      new Request(`http://localhost/api/import/${p.importId}/commit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) }),
      { params: Promise.resolve({ id: p.importId }) },
    );
    expect(commit.status).toBe(200);
    const r = (await commit.json()) as ImportCommitResult;
    expect(r).toMatchObject({ rowsStored: 1, customersMarked: 1, orgsLinked: 1 });

    // Uploading the same file again: already imported, nothing new.
    const again = (await (await previewRoute.POST(upload("export.csv", csv, "Customer sites"), noParams)).json()) as ImportPreview;
    expect(again.alreadyImported).toBe(true);
    expect(again.tabs[0].newRows).toBe(0);
    expect(again.matches[0].status).toBe("matched");
  });

  it("rejects non-multipart bodies, missing files and unknown tabs", async () => {
    const json = await previewRoute.POST(
      new Request("http://localhost/api/import/preview", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      noParams,
    );
    expect(json.status).toBe(400);
    const form = new FormData();
    form.append("tab", "Call list");
    const noFile = await previewRoute.POST(new Request("http://localhost/api/import/preview", { method: "POST", body: form }), noParams);
    expect(noFile.status).toBe(400);
    expect((await noFile.json()).error).toMatch(/file/);
    const badTab = await previewRoute.POST(upload("x.csv", "a,b\n1,2", "Mystery tab"), noParams);
    expect(badTab.status).toBe(400);
    expect((await badTab.json()).error).toMatch(/Customer sites, Salesforce rows, Call list, Contact evidence, Call notes/);
  });
});

describe("POST /api/import/[id]/commit", () => {
  it("validates resolutions and 404s unknown imports", async () => {
    const p = (await (await previewRoute.POST(upload("Call list.csv", "Company,Phone\nTide Works,510-555-0190\n"), noParams)).json()) as ImportPreview;
    const bad = await commitRoute.POST(
      new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resolutions: { [p.matches[0].importRowId]: { action: "merge" } } }) }),
      { params: Promise.resolve({ id: p.importId }) },
    );
    expect(bad.status).toBe(400);
    const missing = await commitRoute.POST(
      new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resolutions: {} }) }),
      { params: Promise.resolve({ id: "imp_missing" }) },
    );
    expect(missing.status).toBe(404);
  });
});
