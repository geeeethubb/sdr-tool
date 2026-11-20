"use client";
/**
 * Optional Apollo enrichment for one facility. "Find people" searches by employer, role and site; "Enrich" is a
 * deliberate action on ONE selected person. Revealed email/phones are labeled "Apollo · unverified".
 * The core workflow never depends on this panel.
 */
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { ChevronRight, KeyRound, LoaderCircle, Mail, Phone, UserSearch } from "lucide-react";
import type {
  EnrichPersonResponse,
  PeopleCandidate,
  PeopleSearchRequest,
  PeopleSearchResponse,
  ProviderStatus,
} from "@/lib/api-types";
import { api, useApi } from "@/lib/client/api";
import { ErrorNotice, Pill } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { splitList } from "@/components/settings/territoryForm";
import f from "./facility.module.css";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function SetupNeeded({ missing }: { missing: string }) {
  return (
    <p className="notice notice-warn small" role="status">
      <KeyRound size={ICON} aria-hidden style={{ flex: "none", marginTop: 2 }} />
      <span>
        Setup needed — add <span className="mono">{missing}</span>. <Link href="/settings">Settings</Link>
      </span>
    </p>
  );
}

function flag(v: boolean | null, yes: string, no: string): string | null {
  if (v === true) return yes;
  if (v === false) return no;
  return null;
}

export function EnrichPanel({ facilityId, onEnriched }: { facilityId: string; onEnriched?: (r: EnrichPersonResponse) => void }) {
  const uid = useId();
  const providers = useApi<ProviderStatus>("/api/settings/providers");
  const [titles, setTitles] = useState("");
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<PeopleSearchResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [enriched, setEnriched] = useState<EnrichPersonResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const knownUnconfigured = providers.data ? !providers.data.apollo.configured : false;
  const missing = providers.data?.apollo.missing ?? "APOLLO_API_KEY";
  const unconfigured = knownUnconfigured || result?.configured === false;

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setSearching(true);
    setError(null);
    setSelected(null);
    setEnriched(null);
    try {
      const body: PeopleSearchRequest = { facilityId };
      const t = splitList(titles);
      if (t.length) body.titles = t;
      const res = await api<PeopleSearchResponse>("/api/enrich/people-search", { method: "POST", json: body });
      setResult(res);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSearching(false);
    }
  };

  const enrich = async () => {
    if (!selected) return;
    setEnriching(true);
    setError(null);
    try {
      const res = await api<EnrichPersonResponse>("/api/enrich/person", { method: "POST", json: { facilityId, apolloId: selected } });
      setEnriched(res);
      onEnriched?.(res);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setEnriching(false);
    }
  };

  const candidates: PeopleCandidate[] = result?.candidates ?? [];
  const sentQuery = result?.query && Object.keys(result.query).length ? result.query : null;

  return (
    <div>
      {unconfigured ? <SetupNeeded missing={missing} /> : null}
      <form onSubmit={search} className="stack-sm" style={{ marginTop: unconfigured ? 10 : 0 }} noValidate>
        <div className="field">
          <label htmlFor={`${uid}-titles`}>Titles (optional)</label>
          <input
            id={`${uid}-titles`}
            className="input"
            value={titles}
            onChange={(e) => setTitles(e.target.value)}
            placeholder="e.g. Packaging manager, Plant manager"
            autoComplete="off"
            disabled={knownUnconfigured}
          />
        </div>
        <div>
          <button type="submit" className="btn" disabled={searching || knownUnconfigured}>
            {searching ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <UserSearch size={ICON} aria-hidden />}
            Find people
          </button>
        </div>
      </form>

      {error ? (
        <div style={{ marginTop: 10 }}>
          <ErrorNotice error={error} />
        </div>
      ) : null}

      {result && result.configured && candidates.length === 0 ? (
        <p className="small muted" style={{ marginTop: 10 }}>
          No matching people found.
        </p>
      ) : null}

      {candidates.length ? (
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="sr-only">Choose one person to enrich</legend>
          <ul className={f.candidates}>
            {candidates.map((c) => {
              const inputId = `${uid}-c-${c.apolloId}`;
              const extras = [flag(c.hasEmail, "Email on file", "No email"), flag(c.hasDirectPhone, "Direct phone on file", "No direct phone")].filter(Boolean);
              return (
                <li key={c.apolloId}>
                  <label className={f.candidate} htmlFor={inputId}>
                    <input
                      id={inputId}
                      type="radio"
                      name={`${uid}-person`}
                      value={c.apolloId}
                      checked={selected === c.apolloId}
                      onChange={() => setSelected(c.apolloId)}
                    />
                    <span style={{ minWidth: 0 }}>
                      <span className={f.candidateName}>{c.name}</span>
                      {c.title ? <span className={f.candidateMeta}> · {c.title}</span> : null}
                      {c.organizationName ? <span className={f.candidateMeta}> · {c.organizationName}</span> : null}
                      <span className={f.candidateMeta} style={{ display: "block" }}>
                        {c.matchNote}
                        {extras.length ? ` · ${extras.join(" · ")}` : ""}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="inline" style={{ marginTop: 10 }}>
            <button type="button" className="btn btn-primary" onClick={() => void enrich()} disabled={!selected || enriching}>
              {enriching ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
              Enrich
            </button>
            <span className="small faint">{selected ? "Saves this person as a contact." : "Select one person."}</span>
          </div>
        </fieldset>
      ) : null}

      {enriched ? (
        <div className={f.revealed} role="status">
          <div className="inline">
            <span className="strong">{enriched.contact.fullName ?? enriched.contact.title ?? "Contact saved"}</span>
            {enriched.contact.title && enriched.contact.fullName ? <span className="small muted">{enriched.contact.title}</span> : null}
            <Pill tone="outline">Apollo · unverified</Pill>
          </div>
          {enriched.revealed.email ? (
            <p className="small inline" style={{ marginTop: 6, gap: 6 }}>
              <Mail size={ICON} aria-hidden />
              {enriched.revealed.email}
              <span className="faint">Apollo · unverified</span>
            </p>
          ) : null}
          {enriched.revealed.phones.map((p) => (
            <p key={p} className="small inline tnum" style={{ marginTop: 4, gap: 6 }}>
              <Phone size={ICON} aria-hidden />
              {p}
              <span className="faint">Apollo · unverified</span>
            </p>
          ))}
          {!enriched.revealed.email && enriched.revealed.phones.length === 0 ? (
            <p className="small muted" style={{ marginTop: 6 }}>
              No email or phone revealed.
            </p>
          ) : null}
          {enriched.note ? <p className="small muted" style={{ marginTop: 6 }}>{enriched.note}</p> : null}
        </div>
      ) : null}

      {sentQuery ? (
        // A disclosure with its chevron (B12), as the record's other sub-disclosures: never a bare grey label.
        <details className={f.subDisc} data-field="sent-to-apollo">
          <summary>
            <ChevronRight size={ICON} aria-hidden className={f.chevron} />
            Sent to Apollo
          </summary>
          <div className={f.subDiscBody}>
            <pre className="small mono" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>
              {JSON.stringify(sentQuery, null, 2)}
            </pre>
          </div>
        </details>
      ) : null}
    </div>
  );
}
