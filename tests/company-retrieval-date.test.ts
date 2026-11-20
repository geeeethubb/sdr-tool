/**
 * Per-claim retrieval dates. Sources are keyed by URL and keep their first retrieval date and provenance, so a page
 * from the saved corpus (or an earlier run) that live research reads again today would otherwise show today's quotes
 * next to the old date. Each live / fixture claim stores when its own quote was retrieved; saved and imported
 * evidence stores none and keeps its source's original date. Temp databases; no network.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { migrate, openDb, type DB } from "@/lib/db";
import { MIGRATIONS } from "@/lib/db/migrations";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { upsertSource } from "@/lib/repo";
import { evidenceByIds } from "@/lib/read";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { executeCompanyResearch, getBriefView } from "@/lib/research/company";
import type { WebResearchJob, WebResearchOutcome, WebResearchProvider } from "@/lib/research/types";
import type { ResearchContext } from "@/lib/research/context";
import type { CompanyResearchInput } from "@/lib/types";

const NOW = new Date("2026-11-19T17:00:00.000Z");
const FETCHED_AT = "2026-11-19T17:00:05.000Z";
const LATER_FETCH = "2026-11-25T09:30:00.000Z";
const OLD_DATE = "2026-01-05T00:00:00.000Z";
const CONTACT = "https://acmesnacks.example/contact";
const NEWS = "https://news.example/acme-snacks-expands";
const ACME: CompanyResearchInput = { query: "Acme Snacks" };
const CONTACT_TEXT = [
  "Acme Snacks",
  "Our production plant bakes crackers and pretzels for grocery stores.",
  "Finished crackers are bagged and packed into shipping cases.",
  "Plant: 100 Industrial Way, Sacramento, CA 95811",
  "Main office: (916) 555-0110",
].join("\n");
const NEWS_PASSAGE = "Acme Snacks bakes crackers at its Sacramento plant.";

const MARIANI = "https://mariani.com/pages/satisfaction-guarantee";
const WP_FULFILLMENT = "https://www.worldpantry.com/fulfillment.html";
const WP_DEF = FIRST_BATCH.find((d) => d.slot === 2)!;

function tmpPath(): string {
  return path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
}

function outcome(docs: { url: string; title: string; text: string; fetchedAt: string; origin?: "fetched" | "cited" }[], query = '"Acme Snacks"'): WebResearchOutcome {
  return {
    provider: "claude",
    model: "claude-opus-5-5",
    searches: [{ query, ok: true, errorCode: null, resultCount: 0 }],
    fetches: docs.filter((d) => d.origin !== "cited").map((d) => ({ url: d.url, ok: true, errorCode: null })),
    hits: [],
    documents: docs.map((d) => ({
      url: d.url,
      finalUrl: d.url,
      title: d.title,
      text: d.text,
      contentType: "text/plain",
      fetchedAt: d.fetchedAt,
      publishedAt: null,
      origin: d.origin ?? "fetched",
    })),
    claims: [],
    toolErrors: [],
    interruption: null,
    stopReason: "end_turn",
    requests: 1,
    usage: { inputTokens: 1, outputTokens: 1, webSearchRequests: 1, webFetchRequests: docs.length },
  };
}

class FakeClaude implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · test";
  constructor(private readonly result: WebResearchOutcome) {}
  async research(_job: WebResearchJob): Promise<WebResearchOutcome> {
    return this.result;
  }
}

function ctx(runId: string, research: WebResearchProvider | null): ResearchContext {
  return { runId, research, geocoder: null, territory: DEFAULT_TERRITORY, now: NOW, log: () => {} };
}

const acmeDocs = (fetchedAt: string) => [
  { url: CONTACT, title: "Contact | Acme Snacks", text: CONTACT_TEXT, fetchedAt },
  { url: NEWS, title: "Acme Snacks expands", text: NEWS_PASSAGE, fetchedAt, origin: "cited" as const },
];

describe("migration 2 adds evidence.retrieved_at", () => {
  it("an existing database keeps its evidence; old rows have no retrieval date (they keep their source's date)", () => {
    const file = tmpPath();
    const raw = new Database(file);
    raw.exec(`CREATE TABLE schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    raw.exec(MIGRATIONS.find((m) => m.id === 1)!.sql);
    raw.prepare(`INSERT INTO schema_migrations (id, name, applied_at) VALUES (1, 'initial', ?)`).run(NOW.toISOString());
    raw
      .prepare(
        `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, status, observed_at, provenance, created_at)
         VALUES ('ev_old', 'k', 'organization', 'org_x', 'product', 'Product: crackers', 'published', ?, 'saved', ?)`,
      )
      .run(OLD_DATE, OLD_DATE);
    migrate(raw);
    expect((raw.prepare(`SELECT id FROM schema_migrations ORDER BY id`).all() as { id: number }[]).map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id)); // 1, 2 and later additive migrations (3 credibility_review)
    expect(raw.prepare(`SELECT id, retrieved_at FROM evidence`).all()).toEqual([{ id: "ev_old", retrieved_at: null }]);
    migrate(raw); // idempotent
    raw.close();
    const db = openDb(file);
    expect(evidenceByIds(db, ["ev_old"])[0]).toMatchObject({ id: "ev_old", retrievedAt: null, observedAt: OLD_DATE });
  });
});

describe("live claims carry their own retrieval date", () => {
  it("a page stored earlier keeps its source date; claims quoted from today's fetch carry today's date", async () => {
    const db = openDb(tmpPath());
    upsertSource(db, { url: CONTACT, title: "Contact | Acme Snacks", provider: "saved", provenance: "saved", retrievedAt: OLD_DATE });
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Snacks", input: ACME });
    const res = await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(outcome(acmeDocs(FETCHED_AT)))));
    expect(res.status).toBe("succeeded");

    // The source row is keyed by URL: it keeps the first retrieval date and provenance.
    expect(db.prepare(`SELECT retrieved_at, provenance FROM sources WHERE url = ?`).get(CONTACT)).toEqual({ retrieved_at: OLD_DATE, provenance: "saved" });
    const live = db
      .prepare(`SELECT e.field, e.retrieved_at, s.url FROM evidence e JOIN sources s ON s.id = e.source_id WHERE e.provenance = 'live'`)
      .all() as { field: string; retrieved_at: string | null; url: string }[];
    expect(live.filter((e) => e.url === CONTACT).map((e) => e.field)).toEqual(expect.arrayContaining(["address", "facility_type", "phone"]));
    for (const e of live) expect(e.retrieved_at, `${e.field} ${e.url}`).toBe(FETCHED_AT);

    // The brief's evidence view exposes it next to the (older) source date.
    const brief = getBriefView(db, res.briefId!)!;
    const address = brief.evidence.find((e) => e.field === "address")!;
    expect(address).toMatchObject({ retrievedAt: FETCHED_AT, provenance: "live" });
    expect(address.source).toMatchObject({ url: CONTACT, retrievedAt: OLD_DATE });

    // A later re-read finds the same claim: one row, still dated when its stored quote was retrieved.
    const before = (db.prepare(`SELECT COUNT(*) AS n FROM evidence`).get() as { n: number }).n;
    await executeCompanyResearch(db, ACME, ctx(runId, new FakeClaude(outcome(acmeDocs(LATER_FETCH)))));
    expect((db.prepare(`SELECT COUNT(*) AS n FROM evidence`).get() as { n: number }).n).toBe(before);
    expect(getBriefView(db, res.briefId!)!.evidence.find((e) => e.field === "address")!.retrievedAt).toBe(FETCHED_AT);
  });

  it("World Pantry: saved corpus evidence keeps its original date (no retrieval date); a live re-read of a corpus page dates only the new claims", async () => {
    const db = openDb(tmpPath());
    ensureWorkspace(db);
    const savedSources = db.prepare(`SELECT url, retrieved_at, provenance FROM sources WHERE url IN (?, ?) ORDER BY url`).all(MARIANI, WP_FULFILLMENT) as {
      url: string;
      retrieved_at: string;
      provenance: string;
    }[];
    expect(savedSources.map((s) => s.provenance)).toEqual(["saved", "saved"]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM evidence WHERE retrieved_at IS NOT NULL`).get()).toEqual({ n: 0 });

    const mariani = {
      url: MARIANI,
      title: "Satisfaction Guarantee – Mariani",
      text: [
        "Mariani dried fruit",
        "Mariani Packing Co. manufacturing plant: 500 Crocker Drive, Vacaville, CA 95688. We pack dried fruit here.",
        "every product purchased from the Mariani website is backed by the WorldPantry.com® Satisfaction Guarantee",
      ].join("\n"),
      fetchedAt: FETCHED_AT,
    };
    const wp = {
      url: WP_FULFILLMENT,
      title: "3PL Ecommerce Fulfillment Services for CPG Brands | World Pantry",
      text: ["Ecommerce Fulfillment Services for CPG Brands", "Flexibility - Support kitting for variety packs, custom kits and gifting"].join("\n"),
      fetchedAt: FETCHED_AT,
    };
    const runId = createRun(db, { kind: "company_research", label: WP_DEF.label, input: WP_DEF.input });
    const res = await executeCompanyResearch(db, WP_DEF.input as CompanyResearchInput, ctx(runId, new FakeClaude(outcome([mariani, wp], '"World Pantry"'))));
    expect(res.briefId).toBeTruthy();

    // Corpus sources keep their saved date and provenance.
    expect(db.prepare(`SELECT url, retrieved_at, provenance FROM sources WHERE url IN (?, ?) ORDER BY url`).all(MARIANI, WP_FULFILLMENT)).toEqual(savedSources);
    // Saved evidence never gains a retrieval date; every live claim has the fetch time.
    expect(db.prepare(`SELECT COUNT(*) AS n FROM evidence WHERE provenance = 'saved' AND retrieved_at IS NOT NULL`).get()).toEqual({ n: 0 });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM evidence WHERE provenance = 'live' AND (retrieved_at IS NULL OR retrieved_at != ?)`).get(FETCHED_AT)).toEqual({ n: 0 });
    // The partner plant's address (a new claim on a saved corpus page) is dated by today's fetch.
    const plantAddress = db
      .prepare(
        `SELECT e.retrieved_at, s.retrieved_at AS source_date FROM evidence e JOIN sources s ON s.id = e.source_id
         JOIN facilities f ON f.id = e.subject_id WHERE e.field = 'address' AND f.address_line = '500 Crocker Drive'`,
      )
      .get() as { retrieved_at: string; source_date: string };
    expect(plantAddress).toEqual({ retrieved_at: FETCHED_AT, source_date: savedSources.find((s) => s.url === MARIANI)!.retrieved_at });

    // In the brief, saved claims show no retrieval date of their own (the UI falls back to the source's date).
    const brief = getBriefView(db, res.briefId!)!;
    const saved = brief.evidence.filter((e) => e.provenance === "saved");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every((e) => e.retrievedAt === null)).toBe(true);
  });
});
