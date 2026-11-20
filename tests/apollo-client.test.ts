import { describe, expect, it } from "vitest";
import { ApolloClient, ApolloError, buildQuery, parseHasDirectPhone, searchPersonName } from "@/lib/enrich/apollo";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Reply = { status: number; body: unknown; headers?: Record<string, string>; text?: boolean };

/** A fetch mock that records requests and plays back replies in order. */
function mockFetch(replies: Reply[]) {
  const calls: Call[] = [];
  const queue = [...replies];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const headers: Record<string, string> = {};
    h.forEach((v, k) => (headers[k] = v));
    calls.push({ url: String(input), method: init?.method ?? "GET", headers, body: init?.body ?? null });
    const r = queue.shift();
    if (!r) throw new Error("unexpected request " + String(input));
    const isText = r.text || typeof r.body === "string";
    return new Response(isText ? String(r.body) : JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": isText ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", ...(r.headers ?? {}) },
    });
  }) as typeof fetch;
  return { impl, calls };
}

const SEARCH_BODY = {
  total_entries: 2,
  people: [
    {
      id: "67bdafd0c3a4c50001bbd7c2",
      first_name: "Avery",
      last_name_obfuscated: "Ex***le",
      title: "Packaging Manager",
      last_refreshed_at: "2026-10-04T23:20:32.690+00:00",
      has_email: true,
      has_city: true,
      has_state: true,
      has_country: true,
      has_direct_phone: "Yes",
      organization: { name: "Harbor Snacks", has_industry: true, has_phone: false },
    },
    {
      id: "67bdafd0c3a4c50001bbd7c3",
      first_name: "Jordan",
      last_name_obfuscated: null,
      title: null,
      has_email: false,
      has_direct_phone: "Maybe: please request direct dial via people/bulk_match",
      organization: null,
    },
  ],
};

describe("query-string building", () => {
  it("keeps bracketed array keys literal and percent-encodes values with %20", () => {
    expect(buildQuery([["person_titles[]", "plant manager"], ["person_locations[]", "Oakland, California"], ["per_page", 10], ["include_similar_titles", true]])).toBe(
      "person_titles[]=plant%20manager&person_locations[]=Oakland%2C%20California&per_page=10&include_similar_titles=true",
    );
  });

  it("treats has_direct_phone as a string hint", () => {
    expect(parseHasDirectPhone("Yes")).toBe(true);
    expect(parseHasDirectPhone("Maybe: please request")).toBeNull();
    expect(parseHasDirectPhone("No")).toBe(false);
    expect(parseHasDirectPhone(undefined)).toBeNull();
    expect(searchPersonName({ id: "x", first_name: "Avery", last_name_obfuscated: "Ex***le" })).toBe("Avery Ex***le");
    expect(searchPersonName({ id: "x" })).toBe("Name hidden by Apollo");
  });
});

describe("People API Search", () => {
  it("sends every parameter in the query string with the documented headers and no body", async () => {
    const f = mockFetch([{ status: 200, body: SEARCH_BODY }]);
    const client = new ApolloClient({ apiKey: "test-key-123", fetchImpl: f.impl });
    const r = await client.searchPeople({
      titles: ["plant manager", "packaging manager"],
      domains: ["harborsnacks.example"],
      locations: ["Oakland, California"],
      perPage: 10,
      page: 1,
    });
    expect(f.calls).toHaveLength(1);
    const c = f.calls[0];
    expect(c.method).toBe("POST");
    expect(c.body).toBeNull();
    const [base, qs] = c.url.split("?");
    expect(base).toBe("https://api.apollo.io/api/v1/mixed_people/api_search");
    expect(qs.split("&")).toEqual([
      "person_titles[]=plant%20manager",
      "person_titles[]=packaging%20manager",
      "include_similar_titles=true",
      "q_organization_domains_list[]=harborsnacks.example",
      "person_locations[]=Oakland%2C%20California",
      "per_page=10",
      "page=1",
    ]);
    expect(c.headers).toMatchObject({
      "x-api-key": "test-key-123",
      "content-type": "application/json",
      "cache-control": "no-cache",
      accept: "application/json",
    });
    expect(r.totalEntries).toBe(2);
    expect(r.people.map((p) => p.id)).toEqual(["67bdafd0c3a4c50001bbd7c2", "67bdafd0c3a4c50001bbd7c3"]);
  });

  it("maps a 401 text/plain body to an auth error", async () => {
    const f = mockFetch([{ status: 401, body: "Invalid API key. See https://docs.apollo.io/reference/authentication for how to authenticate.", text: true }]);
    const client = new ApolloClient({ apiKey: "bad", fetchImpl: f.impl });
    const err = await client.searchPeople({ titles: ["plant manager"] }).catch((e) => e);
    expect(err).toBeInstanceOf(ApolloError);
    expect(err).toMatchObject({ kind: "auth", status: 401 });
    expect(err.message).toMatch(/APOLLO_API_KEY/);
  });

  it("branches on error_details.code for 403 scope errors and honors retry-after on 429", async () => {
    const f = mockFetch([
      { status: 403, body: { error_details: { code: "AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED" }, error_code: "API_INACCESSIBLE" } },
      { status: 429, body: { error_details: { code: "USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED", context: { window: { value: "minute" } } } }, headers: { "retry-after": "42" } },
      { status: 429, body: { error_details: { code: "USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT", suggestions: [{ retry_after_seconds: 60 }] } } },
      { status: 422, body: { error: "Invalid parameters" } },
    ]);
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl });
    const scope = await client.searchPeople({ titles: ["x"] }).catch((e) => e);
    expect(scope).toMatchObject({ kind: "forbidden", status: 403, code: "AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED" });
    expect(scope.message).toMatch(/mixed_people\/api_search/);
    const rl = await client.searchPeople({ titles: ["x"] }).catch((e) => e);
    expect(rl).toMatchObject({ kind: "rate_limit", retryAfterSeconds: 42, code: "USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED" });
    const platform = await client.searchPeople({ titles: ["x"] }).catch((e) => e);
    expect(platform).toMatchObject({ kind: "rate_limit", retryAfterSeconds: 60 });
    const bad = await client.searchPeople({ titles: ["x"] }).catch((e) => e);
    expect(bad).toMatchObject({ kind: "validation", status: 422 });
  });

  it("reports network failures as provider errors", async () => {
    const client = new ApolloClient({ apiKey: "k", fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    await expect(client.searchPeople({ titles: ["x"] })).rejects.toMatchObject({ kind: "network" });
  });
});

describe("People Enrichment and phone polling", () => {
  const MATCH_BODY_TEXT = `{"person":{"id":"68a7ff0cc4dfae00013df1b7","first_name":"Avery","last_name":"Example","name":"Avery Example","title":"Packaging Manager","email":"avery@harborsnacks.example","email_status":"verified","organization":{"name":"Harbor Snacks","primary_domain":"harborsnacks.example"}},"phone_enrichment":{"status":"pending","request_id":"1","message":"Phone enrichment job created"},"request_id":-9045486258674686251,"request_id_str":"-9045486258674686251"}`;

  it("enriches by id without phone reveal unless asked", async () => {
    const f = mockFetch([{ status: 200, body: { person: { id: "p1", name: "Avery Example" } } }]);
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl });
    const r = await client.matchPerson("p1");
    expect(f.calls[0].url).toBe("https://api.apollo.io/api/v1/people/match?id=p1&reveal_personal_emails=false");
    expect(f.calls[0].method).toBe("POST");
    expect(r.person?.name).toBe("Avery Example");
    expect(r.phoneEnrichment).toBeNull();
  });

  it("requests poll-only phone reveal and keeps request_id_str as an exact string", async () => {
    const f = mockFetch([{ status: 200, body: MATCH_BODY_TEXT, headers: { "content-type": "application/json" } }]);
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl });
    const r = await client.matchPerson("68a7ff0cc4dfae00013df1b7", { revealPhone: true });
    expect(f.calls[0].url).toBe(
      "https://api.apollo.io/api/v1/people/match?id=68a7ff0cc4dfae00013df1b7&reveal_personal_emails=false&reveal_phone_number=true&poll_only=true",
    );
    expect(r.requestIdStr).toBe("-9045486258674686251");
    expect(r.phoneEnrichment).toEqual({ status: "pending", message: "Phone enrichment job created" });
    expect(r.person?.email_status).toBe("verified");
  });

  it("polls webhook_result, waits retry_after_seconds, and reads body.webhook_result.people[].phone_numbers", async () => {
    const f = mockFetch([
      { status: 404, body: { error_code: "result_pending", retry_after_seconds: 10 } },
      {
        status: 200,
        body: {
          request_id: "1039995589705121900",
          webhook_status: "skipped",
          request_type: "phone",
          webhook_result: {
            status: "success",
            people: [
              {
                id: "68a7ff0cc4dfae00013df1b7",
                status: "success",
                phone_numbers: [
                  { raw_number: "+1 510-555-0116", sanitized_number: "+15105550116", type_cd: "work_direct", status_cd: "valid_number", dnc_status_cd: "not_found", confidence_cd: "high", position: 0 },
                ],
              },
            ],
          },
        },
      },
    ]);
    const waits: number[] = [];
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl, sleep: async (ms) => void waits.push(ms) });
    const r = await client.pollPhones("-9045486258674686251", "68a7ff0cc4dfae00013df1b7");
    expect(f.calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "https://api.apollo.io/api/v1/webhook_result/-9045486258674686251"],
      ["GET", "https://api.apollo.io/api/v1/webhook_result/-9045486258674686251"],
    ]);
    expect(waits).toEqual([10000]);
    expect(r).toMatchObject({ status: "ready", polls: 2 });
    expect(r.phones[0]).toMatchObject({ sanitized_number: "+15105550116", type_cd: "work_direct" });
  });

  it("stops after three polls and on terminal poll errors", async () => {
    const pending = { status: 404, body: { error_code: "result_pending", retry_after_seconds: 10 } };
    const f = mockFetch([pending, pending, pending]);
    const waits: number[] = [];
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl, sleep: async (ms) => void waits.push(ms) });
    const r = await client.pollPhones("123", "p1");
    expect(r).toMatchObject({ status: "pending", polls: 3, phones: [] });
    expect(f.calls).toHaveLength(3);
    expect(waits).toEqual([10000, 10000]);

    const g = mockFetch([{ status: 404, body: { error_code: "request_id_unknown" } }]);
    const r2 = await new ApolloClient({ apiKey: "k", fetchImpl: g.impl, sleep: async () => {} }).pollPhones("123", "p1");
    expect(r2).toMatchObject({ status: "gone", polls: 1 });
    const h = mockFetch([{ status: 410, body: { error_code: "request_id_expired" } }]);
    const r3 = await new ApolloClient({ apiKey: "k", fetchImpl: h.impl, sleep: async () => {} }).pollPhones("123", "p1");
    expect(r3.status).toBe("gone");
    expect(r3.message).toMatch(/expired/);
  });

  it("maps a 401 on enrichment to an auth error", async () => {
    const f = mockFetch([{ status: 401, body: "Invalid API key.", text: true }]);
    await expect(new ApolloClient({ apiKey: "k", fetchImpl: f.impl }).matchPerson("p1")).rejects.toMatchObject({ kind: "auth", status: 401 });
  });
});
