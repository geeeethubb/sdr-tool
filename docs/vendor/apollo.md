<!-- Retrieved and adversarially cross-checked 2026-11-18 from docs.apollo.io (raw .md / OpenAPI 3.1). -->
# Apollo.io People API Search and People Enrichment: corrected implementation reference (verified 2026-11-18)

Sources: docs.apollo.io `reference/people-api-search`, `reference/people-enrichment`, `reference/bulk-people-enrichment`, `reference/poll-webhook-result`, `reference/rate-limits`, `reference/status-codes`, `reference/authentication`, `docs/create-api-key`, `docs/api-pricing`, `docs/find-people-using-filters`, `docs/enrich-people-data` and `docs/retrieve-mobile-phone-numbers-for-contacts`. The `.md` variants include the OpenAPI 3.1 definition.

## 0. Common
- **Base URL:** `https://api.apollo.io/api/v1`
- **Auth header:** `x-api-key: <key>`. Bearer (OAuth) is for partners only.
- **Headers the docs send:** `Content-Type: application/json`, `Cache-Control: no-cache`, `accept: application/json`, `x-api-key`.
- **Key:** use a scoped key (the default). None of these endpoints needs a master key. Tick these scopes:
  - `api/v1/mixed_people/api_search`
  - `api/v1/people/match`
  - `api/v1/people/bulk_match` (if you use bulk)
  - `api/v1/webhook_result/show`

  Calling an endpoint outside the key's scope returns `403`.
- **Free accounts** must be registered with a work email.
- **Parameter placement:** every documented parameter is `in: query`, including on POST. Send them in the query string with bracketed array keys, e.g. `person_titles[]=sales%20director&person_titles[]=vp%20sales`. The one exception is `bulk_match`'s `details[]`, which goes in a JSON body.
- **Error format:**
  - Branch on `error_details.code` (`DOMAIN.CATEGORY.REASON`), not on messages.
  - The legacy root fields `error`, `error_code` and `message` go away on 2027-02-16.
  - **401 bodies are `text/plain`**, not JSON (`Invalid API key. See https://docs.apollo.io/reference/authentication for how to authenticate.`).
  - **Poll endpoint errors** use a different shape: a bare `{"error_code": "...", "retry_after_seconds": n}`.

## 1. People API Search (find prospects, 0 credits)
`POST /mixed_people/api_search`

**Useful parameters:**
- `person_titles[]`
- `include_similar_titles` (bool; `false` means strict title match)
- `person_not_titles[]`: `person_titles[]` + `person_not_titles[]` must total fewer than 100 unique titles, or you get 422
- `person_not_past_titles[]`: its own limit of fewer than 100
- `person_seniorities[]`: `owner, founder, c_suite, partner, vp, head, director, manager, senior, entry, intern`
- `person_locations[]` / `person_not_locations[]`: where the person lives. Cities, US states, countries, and postal codes for US, UK and DE; German codes take the form `10115, germany`.
- `organization_locations[]` / `organization_not_locations[]`: employer HQ only
- `q_organization_domains_list[]`: no `www.` or `@`; up to 1,000 domains; matches current or past employer
- `organization_ids[]`
- `q_keywords`
- `q_person_name`
- `contact_email_status[]`: `verified | unverified | likely to engage | unavailable`
- `organization_num_employees_ranges[]`, e.g. `"1,10"`
- `revenue_range[min]`, `revenue_range[max]`
- `organization_industry_tag_ids[]`, `organization_industries[]` (exact lowercase Apollo names)
- NAICS and SIC include/exclude filters
- technology UID filters, job-posting filters, headcount-growth filters
- `lookalike_organization_ids[]`: max 5; more returns a validation error, status code not documented
- `not_organization_websites_list[]`
- `page`, `per_page` (1–100)

**Cap:** 50,000 records (100 per page × 500 pages).

**200 response:**
```json
{ "total_entries": 232764882,
  "people": [{
    "id": "67bdafd0c3a4c50001bbd7c2",
    "first_name": "Andrew",
    "last_name_obfuscated": "Hu***n",
    "title": "Professor ...",            // string | null
    "last_refreshed_at": "2025-11-04T23:20:32.690+00:00",
    "has_email": true,                  // boolean
    "has_city": true, "has_state": true, "has_country": true,
    "has_direct_phone": "Yes",          // STRING: "Yes" or "Maybe: ..." (wording varies; match prefix "Maybe")
    "organization": { "name": "Scicomm Media", "has_industry": true, "has_phone": false,
      "has_city": true, "has_state": true, "has_country": true, "has_zip_code": false,
      "has_revenue": false, "has_employee_count": true } }] }
```
- The response does **not** include `last_name`, email, phone, `linkedin_url`, organization `id` or organization domain.
- There is no pagination object and `page` / `per_page` are not echoed back. Compute pages yourself: `ceil(min(total_entries, 50000) / per_page)`.
- To get the full profile, pass `people[].id` to enrichment as `id`. The enrichment doc calls this `person_id`; it is the same value.

**Errors:**
- `401` text/plain
- `403` `error_details.code = AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED` (legacy `error_code: API_INACCESSIBLE`)
- `422` `{"error":"Invalid parameters"}`, may also carry `error_details`
- `429` `USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED`

## 2. People Enrichment (reveal one lead)
`POST /people/match`, scope `api/v1/people/match`, OAuth `people_match`.

**Query parameters:**
- Identifiers: `id` (best, from search), `email`, `hashed_email` (MD5 or SHA-256), `first_name` + `last_name` or `name`, `domain` (no `www.` or `@`), `organization_name`, `linkedin_url`
- `reveal_personal_emails` (default false; never revealed for GDPR regions)
- `reveal_phone_number` (default false)
- `webhook_url` (public HTTPS)
- `poll_only` (default false)
- `run_waterfall_email`, `run_waterfall_phone`

**Rules:**
- `reveal_phone_number=true` (or either waterfall flag) needs **either** `webhook_url` **or** `poll_only=true`.
  - Missing both returns `400 SEARCH.VALIDATION.WEBHOOK_URL_REQUIRED` ("Please add a valid 'webhook_url' parameter when using 'reveal_phone_number'").
  - Sending both returns `400 SEARCH.VALIDATION.WEBHOOK_URL_WITH_POLL_ONLY` ("Do not pass 'webhook_url' with poll_only=true").
- A local MVP has no public HTTPS URL, so use: `POST /people/match?id=<id>&reveal_phone_number=true&poll_only=true`.

**Synchronous 200 response (top level):**
- `person`:
  - `id`, `first_name`, `last_name`, `name`, `title`, `headline`, `linkedin_url`, `email`, `email_status`, `photo_url`
  - `match_confidence` (`high | medium | low | none`), `organization_id`, `city`, `state`, `country`
  - `departments[]`, `subdepartments[]`, `functions[]`, `seniority`
  - `employment_history[]` with `organization_id`, `organization_name`, `title`, `start_date`, `end_date`, `current`
  - `organization{}` with `id`, `name`, `website_url`, `primary_domain`, `phone` (may be null), `primary_phone{}`, `industry`, `estimated_num_employees`, `raw_address`, `city`, `state`, `country`, `current_technologies[]` and more
  - `contact{}`: in the example it holds `phone_numbers[]` (`raw_number`, `sanitized_number`, `type`, `position`, `status`, `dnc_status`, …). Its presence probably depends on the person being saved as a contact (not documented).
  - There is **no** `person.phone_numbers` and no personal-emails field in the example.
- `phone_enrichment`: present only if `reveal_phone_number=true`, the person matched, and `run_waterfall_phone` is not used.
  - `status`: `pending` (job created), `skipped` (no direct-dial access, or enrichment already in progress) or `not_attempted` (not a saved Apollo person record; no phone credits charged)
  - `request_id`: internal; **never** poll with it
  - `message`
- `waterfall`: `{status, message}`, present only with the waterfall flags.
- `request_id`: the schema says int64 but the example shows a string. **Ignore it.**
- `request_id_str`: string matching `^-?[0-9]+$`. **It can be negative**, e.g. `-9045486258674686251`. Store it as an opaque string and pass it unchanged.

Mobile and direct-dial numbers are **never** in the synchronous response. It may include the employer phone.

**Errors:**
- `400` (both codes above)
- `401` text/plain
- `429`
- 403 and 422 are not documented on this page; see the generic Status Codes page.

**Bulk:** `POST /people/bulk_match`, scope `api/v1/people/bulk_match`, OAuth `people_bulk_match`.
- Request:
  - JSON body `{"details":[{"id":"..."}, …]}`, up to 10 entries
  - The same `reveal_*`, `webhook_url` and `poll_only` flags go in the query string
- Response:
  - `status`, `total_requested_enrichments`, `unique_enriched_records` (a billing count), `missing_records`, `credits_consumed` (can be fractional; parse as decimal)
  - `matches[]`: entries are `null` for unmatched people
  - One top-level `phone_enrichment` and one `request_id_str` cover the whole batch

## 3. Getting phone numbers by polling
`GET /webhook_result/{request_id}`, scope `api/v1/webhook_result/show`, OAuth `webhook_result_read`, 0 credits. Results are kept 30 days.

1. After `/people/match`, poll **only** if `phone_enrichment.status === "pending"`.
   - If `phone_enrichment` is missing, or its status is `skipped` or `not_attempted`, no job exists. Polling would return `404 request_id_unknown`.
2. `GET /webhook_result/<request_id_str>` and handle the response:
   - `404 {"error_code":"result_pending","retry_after_seconds":10}`: wait that many seconds and repeat. That wait "does not guarantee" the result will be ready, so cap the total number of attempts yourself.
   - `200`: success. Read **`body.webhook_result`**, not the top level of the body:
   ```json
   { "request_id": "1039995589705121900",
     "webhook_status": "skipped",          // always "skipped" for poll_only (not an error); enum in_progress|success|failed|skipped
     "request_type": "phone",               // email|phone|waterfall
     "last_dispatched_at": null, "failure_reason": null,
     "webhook_result": {
       "status": "success", "total_requested_enrichments": 1, "unique_enriched_records": 1,
       "missing_records": 0, "credits_consumed": 8,
       "people": [{ "id": "68a7ff0cc4dfae00013df1b7", "status": "success",
         "phone_numbers": [{ "raw_number": "+1 202-555-0116", "sanitized_number": "+12025550116",
           "type_cd": "mobile", "status_cd": "valid_number", "dnc_status_cd": "not_found",
           "confidence_cd": "high", "position": 0 }] }] } }
   ```
     - Match `people[].id` to `person.id`.
     - `type_cd` takes values such as `mobile`, `work_direct`, `other` or `null`.
     - Dial `sanitized_number`.
     - Show `dnc_status_cd`. Its values are not enumerated in the docs; the example shows `not_found`.
     - `credits_consumed` is illustrative in the docs and varies with the request.
   - Terminal responses (stop polling):
     - `404 request_id_unknown`
     - `410 request_id_expired` (start a new enrichment)
     - `400 invalid_request_id`
   - `429`: wait for `retry-after`.
3. Webhooks are an alternative if a public HTTPS endpoint exists later. Apollo POSTs the **unwrapped** `webhook_result` body shown above. Apollo may retry, so the handler must be idempotent.

## 4. Credits
- **Search:** 0.
- **Enrichment and bulk:** 1–9 per person, charged only when credit-consuming data is found.
  - 1 credit for demographics or email.
  - +8 credits if a mobile phone is returned.
  - No demographic charge when `match_confidence` is `none`; a `low` match is charged only if it returns data you didn't send.
- **Waterfall:** email typically 1–4 credits (can be 20+); phone typically 8–25 (can be 45+). Some vendors charge even when they find nothing.
- **Poll:** 0.

## 5. Rate limits (per team, per endpoint; minute, hour and day windows all enforced)

| Group | Window | Free | Basic | Professional | Organization |
|---|---|---|---|---|---|
| Search (people search) | /min | 50 | 200 | 200 | 200 |
| | /hour | 200 | 6,000 | 6,000 | 6,000 |
| | /day | 600 | 50,000 | 50,000 | 50,000 |
| Enrichment (match, bulk_match) | /min | 50 (20 bulk) | 1,000 | 1,000 | 1,000 |
| | /hour | 200 (100 bulk) | none | none | none |
| | /day | 600 | none | none | none |
| Default plan limits (other endpoints, probably including `webhook_result`; inferred, not stated) | /min | 50 | 200 | 200 | 200 |
| | /hour | 200 | 400 | 400 | 600 |
| | /day | 600 | 2,000 | 2,000 | 6,000 |

**Response headers:** `x-rate-limit-minute`, `x-rate-limit-hourly`, `x-rate-limit-24-hour`, `x-minute-usage`, `x-hourly-usage`, `x-24-hour-usage`, and `x-{minute,hourly,24-hour}-requests-left`.
- They are absent on auth errors.
- For an unlimited window the `x-rate-limit-*` header is empty and no usage headers are sent.

**429 handling:**
- `USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED`: wait for the `retry-after` header (seconds). `error_details.context.window.value` is `minute`, `hour` or `day`.
- `USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT`: there is no `retry-after`; use `error_details.suggestions[].retry_after_seconds` (60).

## 6. Build checklist
1. Search with the query-string `[]` params. Show `first_name`, `last_name_obfuscated`, `title` (nullable), `organization.name`, and the `has_email` / `has_direct_phone` hints. Treat `has_direct_phone` as a string.
2. Reveal by `id` through `/people/match?id=…&reveal_phone_number=true&poll_only=true`. This costs 1 credit, plus 8 if a mobile is found.
3. Persist `request_id_str` as a string (it may be negative). Poll only when `phone_enrichment.status` is `pending`.
4. Read numbers from `pollResponse.webhook_result.people[].phone_numbers[]`. Treat `webhook_status: "skipped"` as normal.
5. Handle 401 as text, branch on `error_details.code` for everything else, and honour `retry-after` and `retry_after_seconds`.