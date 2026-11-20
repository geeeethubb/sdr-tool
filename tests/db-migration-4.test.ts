/**
 * Migration 4 (docs/pilot/IMPLEMENTATION_PLAN.md B8, decision 3): campaigns.create_key with a partial unique index, so
 * create-with-members is idempotent per dialog requestKey. Additive only. Temp databases only (never ./data).
 */
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { migrate, openDb, type DB } from "@/lib/db";
import { MIGRATIONS } from "@/lib/db/migrations";
import { CREDIBILITY_RULES_VERSION } from "@/lib/review/version";

const opened: { db: DB; file: string }[] = [];
function tmpFile(): string {
  return path.join(os.tmpdir(), `sdr-m4-${crypto.randomUUID()}.sqlite`);
}
afterEach(() => {
  for (const { db, file } of opened.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  }
});

const columns = (db: DB) => (db.prepare(`PRAGMA table_info(campaigns)`).all() as { name: string }[]).map((c) => c.name);
const applied = (db: DB) => (db.prepare(`SELECT id FROM schema_migrations ORDER BY id`).all() as { id: number }[]).map((r) => r.id);
const insert = (db: DB, id: string, key: string | null) =>
  db.prepare(`INSERT INTO campaigns (id, name, created_at, updated_at, create_key) VALUES (?, ?, ?, ?, ?)`).run(id, "Same name", "2026-11-20", "2026-11-20", key);

describe("migration 4: campaign_create_key", () => {
  it("is the last migration, and the rules version is 3", () => {
    expect(MIGRATIONS[MIGRATIONS.length - 1]).toMatchObject({ id: 4, name: "campaign_create_key" });
    expect(CREDIBILITY_RULES_VERSION).toBe(3);
  });

  it("applies on a fresh database", () => {
    const file = tmpFile();
    const db = openDb(file);
    opened.push({ db, file });
    expect(applied(db)).toEqual([1, 2, 3, 4]);
    expect(columns(db)).toContain("create_key");
    const idx = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_campaigns_create_key'`).get() as { sql: string } | undefined;
    expect(idx?.sql).toMatch(/WHERE create_key IS NOT NULL/);
  });

  it("applies on a database migrated to 3, keeping its rows", () => {
    const file = tmpFile();
    const raw = new Database(file);
    raw.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    for (const m of MIGRATIONS.filter((x) => x.id <= 3)) {
      raw.exec(m.sql);
      raw.prepare(`INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)`).run(m.id, m.name, "2026-11-01T00:00:00Z");
    }
    raw.prepare(`INSERT INTO campaigns (id, name, created_at, updated_at) VALUES ('c_old', 'Older list', '2026-11-01', '2026-11-01')`).run();
    expect((raw.prepare(`PRAGMA table_info(campaigns)`).all() as { name: string }[]).map((c) => c.name)).not.toContain("create_key");
    migrate(raw);
    opened.push({ db: raw, file });
    expect(applied(raw)).toEqual([1, 2, 3, 4]);
    expect(columns(raw)).toContain("create_key");
    expect(raw.prepare(`SELECT name, create_key FROM campaigns WHERE id = 'c_old'`).get()).toEqual({ name: "Older list", create_key: null });
  });

  it("NULL keys coexist; a duplicate non-NULL key throws; duplicate names stay allowed", () => {
    const file = tmpFile();
    const db = openDb(file);
    opened.push({ db, file });
    insert(db, "c1", null);
    insert(db, "c2", null);
    insert(db, "c3", "key_abcdef12");
    expect(() => insert(db, "c4", "key_abcdef12")).toThrow(/UNIQUE/);
    insert(db, "c5", "key_other123");
    expect((db.prepare(`SELECT COUNT(*) AS n FROM campaigns WHERE name = 'Same name'`).get() as { n: number }).n).toBe(4);
  });

  it("re-running migrate is a no-op", () => {
    const file = tmpFile();
    const db = openDb(file);
    opened.push({ db, file });
    const before = db.prepare(`SELECT id, applied_at FROM schema_migrations ORDER BY id`).all();
    migrate(db);
    migrate(db);
    expect(db.prepare(`SELECT id, applied_at FROM schema_migrations ORDER BY id`).all()).toEqual(before);
    expect(columns(db).filter((c) => c === "create_key")).toHaveLength(1);
  });
});
