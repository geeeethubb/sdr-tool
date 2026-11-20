import { afterEach, describe, expect, it } from "vitest";
import { guardRequest, handle, json } from "@/lib/http";

const ok = handle(async () => json({ ok: true }));
const ctx = { params: Promise.resolve({}) };

function req(method: string, headers: Record<string, string>) {
  return new Request("http://localhost/api/test", { method, headers, body: method === "GET" ? undefined : "{}" });
}

afterEach(() => {
  delete process.env.SDR_ALLOWED_HOSTS;
});

describe("guardRequest", () => {
  it("lets server-side requests without Host/Origin through", async () => {
    expect(guardRequest(new Request("http://localhost/api/x"))).toBeNull();
    expect((await ok(new Request("http://localhost/api/x", { method: "POST", body: "{}" }), ctx)).status).toBe(200);
  });

  it("accepts same-origin browser requests on localhost and 127.0.0.1", async () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
      const r = req("POST", { host, origin: `http://${host}`, "sec-fetch-site": "same-origin" });
      expect((await ok(r, ctx)).status).toBe(200);
    }
  });

  it("rejects requests addressed to another host name (DNS rebinding)", async () => {
    const r = req("GET", { host: "attacker.example:3000" });
    const res = await ok(r, ctx);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("forbidden");
  });

  it("allows explicitly configured extra hosts", async () => {
    process.env.SDR_ALLOWED_HOSTS = "sdr-laptop.local";
    expect((await ok(req("GET", { host: "sdr-laptop.local:3000" }), ctx)).status).toBe(200);
  });

  it("blocks cross-site writes, including opaque 'null' origins", async () => {
    const cross = req("POST", { host: "127.0.0.1:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    expect((await ok(cross, ctx)).status).toBe(403);
    const nullOrigin = req("POST", { host: "127.0.0.1:3000", origin: "null" });
    expect((await ok(nullOrigin, ctx)).status).toBe(403);
    const otherPort = req("POST", { host: "127.0.0.1:3000", origin: "http://127.0.0.1:4000" });
    expect((await ok(otherPort, ctx)).status).toBe(403);
  });

  it("does not block cross-site GETs on a local host (reads are protected by the Host check)", async () => {
    expect((await ok(req("GET", { host: "localhost:3000", "sec-fetch-site": "cross-site" }), ctx)).status).toBe(200);
  });
});
