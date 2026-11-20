import crypto from "node:crypto";

/** Random identifier with a readable prefix, e.g. newId("act") -> "act_9f8c...". */
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

/** Deterministic identifier from a natural key: the same key always yields the same id. */
export function stableId(prefix: string, ...parts: (string | number | null | undefined)[]): string {
  const h = crypto.createHash("sha256").update(parts.map((p) => String(p ?? "")).join("␟")).digest("hex");
  return `${prefix}_${h.slice(0, 20)}`;
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function nowIso(now?: Date): string {
  return (now ?? new Date()).toISOString();
}
