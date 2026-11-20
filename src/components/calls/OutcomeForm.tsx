"use client";
/**
 * Outcome entry beside the call context. One save records the attempt plus any referral, callback,
 * meeting, retirement and do-not-contact flag. The idempotency key is created once per form instance and
 * reused on retry, so a retried save never duplicates. Drafts survive a reload (sessionStorage).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CalendarClock, CalendarCheck, Loader2, PhoneOff, Plus, UserPlus } from "lucide-react";
import type { QueueItem, SaveCallResponse } from "@/lib/api-types";
import type { CallOutcome } from "@/lib/types";
import { CALL_OUTCOMES } from "@/lib/types";
import { api, newIdempotencyKey } from "@/lib/client/api";
import { ErrorNotice } from "@/components/ui";
import {
  ERROR_ORDER,
  REFERRAL_TOGGLE_OUTCOMES,
  buildSaveCallRequest,
  callbackActive,
  callbackAvailable,
  callbackRequired,
  defaultCallbackAction,
  defaultCallbackZone,
  emptyDraft,
  isDirty,
  quickDates,
  referralActive,
  showsConversationFields,
  validateDraft,
  zoneOptions,
  type DraftErrorKey,
  type DraftErrors,
  type OutcomeDraft,
  type WrongNumberKind,
} from "./outcome";
import { sessionGet, sessionRemove, sessionSet } from "./browser";
import { UNASSIGNED } from "@/lib/client/vocabulary";
import { ICON } from "@/components/ui/icons";
import s from "./calls.module.css";

/* ------------------------------------------------------------------ */
/* Draft persistence                                                   */
/* ------------------------------------------------------------------ */

interface StoredDraft {
  v: 1;
  draft: OutcomeDraft;
  key: string;
  at: string;
}
const DRAFT_TTL_MS = 12 * 60 * 60 * 1000;

export function draftStorageKey(facilityId: string): string {
  return `sdr:outcome:${facilityId}`;
}

function readDraft(facilityId: string): StoredDraft | null {
  const st = sessionGet<StoredDraft>(draftStorageKey(facilityId));
  if (!st || st.v !== 1 || !st.draft || !st.key) return null;
  if (Date.now() - new Date(st.at).getTime() > DRAFT_TTL_MS) return null;
  return st;
}

export function hasStoredDraft(facilityId: string): boolean {
  return readDraft(facilityId) !== null;
}

export function clearStoredDraft(facilityId: string): void {
  sessionRemove(draftStorageKey(facilityId));
}

/* ------------------------------------------------------------------ */
/* Form                                                                */
/* ------------------------------------------------------------------ */

interface Props {
  item: QueueItem;
  blockId: string | null;
  campaignId: string | null;
  autoFocus: boolean;
  onSaved: (res: SaveCallResponse, draft: OutcomeDraft) => void;
  onCancel: () => void;
}

const WRONG_KINDS: { value: WrongNumberKind; label: string; hint: string }[] = [
  { value: "wrong_person", label: "Wrong person at this number", hint: "Retires this contact–number pairing" },
  { value: "disconnected", label: "Line disconnected", hint: "Retires the number for everyone" },
  { value: "unsure", label: "Not sure", hint: "Keeps the number" },
];

export function OutcomeForm({ item, blockId, campaignId, autoFocus, onSaved, onCancel }: Props) {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  // A route label that documents its own zone ("Eastern time") sets the callback default; otherwise the site's zone.
  const tz = defaultCallbackZone(item);

  const [stored] = useState(() => readDraft(item.facilityId));
  const [draft, setDraft] = useState<OutcomeDraft>(() => (stored ? { ...emptyDraft(tz), ...stored.draft } : emptyDraft(tz)));
  const [idempotencyKey] = useState(() => stored?.key ?? newIdempotencyKey());
  const [errors, setErrors] = useState<DraftErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const firstOutcomeRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (autoFocus) firstOutcomeRef.current?.focus();
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft across reloads until it is saved or discarded.
  useEffect(() => {
    if (isDirty(draft, tz)) sessionSet(draftStorageKey(item.facilityId), { v: 1, draft, key: idempotencyKey, at: new Date().toISOString() } satisfies StoredDraft);
    else sessionRemove(draftStorageKey(item.facilityId));
  }, [draft, tz, item.facilityId, idempotencyKey]);

  // After a failed submit, re-check as the rep fixes fields.
  useEffect(() => {
    if (attempted) setErrors(validateDraft(draft));
  }, [draft, attempted]);

  const set = <K extends keyof OutcomeDraft>(k: K, v: OutcomeDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  // Switching outcomes never hides details already entered: a referral or callback carries over where allowed.
  const chooseOutcome = (o: CallOutcome) =>
    setDraft((d) => ({
      ...d,
      outcome: o,
      referralOn: d.referralOn || d.outcome === "referral",
      callbackOn: d.callbackOn || o === "callback_agreed" || d.outcome === "callback_agreed",
    }));

  const referral = referralActive(draft);
  const callback = callbackActive(draft);
  const conversation = showsConversationFields(draft.outcome);
  const zones = useMemo(() => zoneOptions(tz, draft.cbTimezone, draft.mtgTimezone), [tz, draft.cbTimezone, draft.mtgTimezone]);
  const dates = useMemo(() => quickDates(new Date(), draft.cbTimezone || tz, 4), [draft.cbTimezone, tz]);
  const actionDefault = defaultCallbackAction(draft, item);

  const focusFirstError = (errs: DraftErrors) => {
    const first = ERROR_ORDER.find((k) => errs[k]);
    if (!first) return;
    const el = formRef.current?.querySelector<HTMLElement>(`[data-err="${first}"]`);
    el?.focus();
  };

  const submit = async () => {
    if (savingRef.current) return;
    const errs = validateDraft(draft);
    setAttempted(true);
    setErrors(errs);
    if (Object.keys(errs).length) {
      focusFirstError(errs);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const body = buildSaveCallRequest(draft, { item, idempotencyKey, callBlockId: blockId, campaignId });
      const res = await api<SaveCallResponse>("/api/calls", { method: "POST", json: body });
      clearStoredDraft(item.facilityId);
      onSaved(res, draft);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const cancel = () => {
    if (isDirty(draft, tz) && !window.confirm("Discard this outcome?")) return;
    clearStoredDraft(item.facilityId);
    onCancel();
  };

  const onFormKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter") return;
    const target = e.target as HTMLElement;
    if ((e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
      return;
    }
    // A stray Enter in a single-line input must not save mid-call.
    if (target.tagName === "INPUT" && !["checkbox", "radio", "submit", "button"].includes((target as HTMLInputElement).type)) e.preventDefault();
  };

  const err = (k: DraftErrorKey) =>
    errors[k] ? (
      <p className="error-text" id={id(`err-${k}`)}>
        {errors[k]}
      </p>
    ) : null;
  const errProps = (k: DraftErrorKey) => ({
    "data-err": k,
    "aria-invalid": errors[k] ? (true as const) : undefined,
    "aria-describedby": errors[k] ? id(`err-${k}`) : undefined,
  });

  return (
    <form
      ref={formRef}
      className={s.form}
      noValidate
      aria-labelledby={id("title")}
      onKeyDown={onFormKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className={s.formBody}>
        <h3 className={s.formTitle} id={id("title")}>
          Log outcome
        </h3>

        <fieldset className={s.fieldset}>
          <legend className="label">Outcome</legend>
          <div className={`seg ${s.outcomes}`}>
            {CALL_OUTCOMES.map((o, i) => (
              <button
                key={o.value}
                ref={i === 0 ? firstOutcomeRef : undefined}
                type="button"
                aria-pressed={draft.outcome === o.value}
                onClick={() => chooseOutcome(o.value)}
                {...(i === 0 ? { "data-err": "outcome", "aria-describedby": errors.outcome ? id("err-outcome") : undefined } : {})}
              >
                {o.label}
              </button>
            ))}
          </div>
          {err("outcome")}
        </fieldset>

        {conversation ? (
          <Field label="Who answered" htmlFor={id("answered")}>
            <input id={id("answered")} className="input" value={draft.answeredBy} onChange={(e) => set("answeredBy", e.target.value)} autoComplete="off" />
          </Field>
        ) : null}

        {draft.outcome && (REFERRAL_TOGGLE_OUTCOMES.includes(draft.outcome) || (callbackAvailable(draft.outcome) && !callbackRequired(draft.outcome))) ? (
          <div className={s.toggles}>
            {REFERRAL_TOGGLE_OUTCOMES.includes(draft.outcome) ? (
              <button
                type="button"
                className={`btn btn-sm ${s.toggleBtn}`}
                aria-pressed={draft.referralOn}
                aria-controls={draft.referralOn ? id("referral") : undefined}
                onClick={() => set("referralOn", !draft.referralOn)}
              >
                <Plus size={ICON} aria-hidden /> Referral
              </button>
            ) : null}
            {callbackAvailable(draft.outcome) && !callbackRequired(draft.outcome) ? (
              <button
                type="button"
                className={`btn btn-sm ${s.toggleBtn}`}
                aria-pressed={draft.callbackOn}
                aria-controls={draft.callbackOn ? id("callback") : undefined}
                onClick={() => set("callbackOn", !draft.callbackOn)}
              >
                <CalendarClock size={ICON} aria-hidden /> Add callback
              </button>
            ) : null}
          </div>
        ) : null}

        {draft.outcome === "wrong_number" ? (
          <fieldset className={`${s.fieldset} ${s.section}`} aria-describedby={errors.wrongKind ? id("err-wrongKind") : undefined}>
            <legend className={s.sectionHead}>
              <PhoneOff size={ICON} aria-hidden /> What was wrong?
            </legend>
            <div className={s.radios}>
              {WRONG_KINDS.map((w, i) => (
                <label key={w.value} className={s.radio}>
                  <input
                    type="radio"
                    name={id("wrong")}
                    value={w.value}
                    checked={draft.wrongKind === w.value}
                    onChange={() => set("wrongKind", w.value)}
                    {...(i === 0 ? errProps("wrongKind") : {})}
                  />
                  <span>
                    {w.label}
                    <small>{w.hint}</small>
                  </span>
                </label>
              ))}
            </div>
            {err("wrongKind")}
          </fieldset>
        ) : null}

        {referral ? (
          <section className={s.section} id={id("referral")} aria-labelledby={id("referral-h")}>
            <h4 className={s.sectionHead} id={id("referral-h")}>
              <UserPlus size={ICON} aria-hidden /> Referral
            </h4>
            <div className={s.grid2}>
              <Field label="Ask for (name)" htmlFor={id("askName")}>
                <input id={id("askName")} className="input" value={draft.askForName} onChange={(e) => set("askForName", e.target.value)} autoComplete="off" {...errProps("referral")} />
              </Field>
              <Field label="Role/title" htmlFor={id("askTitle")}>
                <input id={id("askTitle")} className="input" value={draft.askForTitle} onChange={(e) => set("askForTitle", e.target.value)} autoComplete="off" aria-invalid={errors.referral ? true : undefined} />
              </Field>
              <Field label="Referred by (name)" htmlFor={id("refName")}>
                <input id={id("refName")} className="input" value={draft.referrerName} onChange={(e) => set("referrerName", e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Referrer role" htmlFor={id("refRole")}>
                <input id={id("refRole")} className="input" value={draft.referrerRole} placeholder="Receptionist" onChange={(e) => set("referrerRole", e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Direct line (optional)" htmlFor={id("askPhone")}>
                <input
                  id={id("askPhone")}
                  className="input tnum"
                  type="tel"
                  inputMode="tel"
                  value={draft.askForPhone}
                  onChange={(e) => set("askForPhone", e.target.value)}
                  autoComplete="off"
                  {...errProps("askForPhone")}
                />
                {err("askForPhone")}
              </Field>
            </div>
            {err("referral")}
          </section>
        ) : null}

        {callback ? (
          <section className={s.section} id={id("callback")} aria-labelledby={id("callback-h")}>
            <h4 className={s.sectionHead} id={id("callback-h")}>
              <CalendarClock size={ICON} aria-hidden /> Callback
            </h4>
            <div className={s.quick} role="group" aria-label="Quick dates">
              {dates.map((q) => (
                <button key={q.date} type="button" className={`btn btn-sm ${s.toggleBtn}`} aria-pressed={draft.cbDate === q.date} onClick={() => set("cbDate", q.date)}>
                  {q.label}
                </button>
              ))}
            </div>
            <div className={s.grid2}>
              <Field label="Date" htmlFor={id("cbDate")}>
                <input id={id("cbDate")} className="input tnum" type="date" value={draft.cbDate} onChange={(e) => set("cbDate", e.target.value)} {...errProps("cbDate")} />
                {err("cbDate")}
              </Field>
              <Field label="Time" htmlFor={id("cbTime")}>
                <input id={id("cbTime")} className="input tnum" type="time" step={300} value={draft.cbTime} onChange={(e) => set("cbTime", e.target.value)} {...errProps("cbTime")} />
                {err("cbTime")}
              </Field>
              <Field label="Time zone" htmlFor={id("cbTz")}>
                <select id={id("cbTz")} className="select" value={draft.cbTimezone} onChange={(e) => set("cbTimezone", e.target.value)} {...errProps("cbTimezone")}>
                  {zones.map((z) => (
                    <option key={z.tz} value={z.tz}>
                      {z.label}
                      {z.tz === tz ? " · facility" : ""}
                    </option>
                  ))}
                </select>
                {err("cbTimezone")}
              </Field>
              <Field label="Window" htmlFor={id("cbWindow")}>
                <input id={id("cbWindow")} className="input" value={draft.cbWindow} placeholder="after 10" onChange={(e) => set("cbWindow", e.target.value)} autoComplete="off" />
              </Field>
            </div>
            <Field label="Agreed action" htmlFor={id("cbAction")}>
              <input id={id("cbAction")} className="input" value={draft.cbAction || actionDefault} onChange={(e) => set("cbAction", e.target.value)} autoComplete="off" />
            </Field>
            {referral ? (
              <fieldset className={s.fieldset}>
                <legend className="label">Call back</legend>
                <div className={s.radios}>
                  <label className={s.radio}>
                    <input type="radio" name={id("who")} checked={draft.cbWho === "referred"} onChange={() => set("cbWho", "referred")} />
                    <span>{draft.askForName.trim() || draft.askForTitle.trim() || "Referred contact"}</span>
                  </label>
                  <label className={s.radio}>
                    <input type="radio" name={id("who")} checked={draft.cbWho === "current"} onChange={() => set("cbWho", "current")} />
                    <span>{item.contact.name || item.contact.targetRole || "Current contact"}</span>
                  </label>
                </div>
              </fieldset>
            ) : null}
          </section>
        ) : null}

        {draft.outcome === "meeting_booked" ? (
          <section className={s.section} aria-labelledby={id("mtg-h")}>
            <h4 className={s.sectionHead} id={id("mtg-h")}>
              <CalendarCheck size={ICON} aria-hidden /> Meeting
            </h4>
            <div className={s.grid2}>
              <Field label="Date" htmlFor={id("mtgDate")}>
                <input id={id("mtgDate")} className="input tnum" type="date" value={draft.mtgDate} onChange={(e) => set("mtgDate", e.target.value)} {...errProps("mtgDate")} />
                {err("mtgDate")}
              </Field>
              <Field label="Time" htmlFor={id("mtgTime")}>
                <input id={id("mtgTime")} className="input tnum" type="time" step={300} value={draft.mtgTime} onChange={(e) => set("mtgTime", e.target.value)} {...errProps("mtgTime")} />
                {err("mtgTime")}
              </Field>
              <Field label="Time zone" htmlFor={id("mtgTz")}>
                <select id={id("mtgTz")} className="select" value={draft.mtgTimezone} onChange={(e) => set("mtgTimezone", e.target.value)} {...errProps("mtgTimezone")}>
                  {zones.map((z) => (
                    <option key={z.tz} value={z.tz}>
                      {z.label}
                      {z.tz === tz ? " · facility" : ""}
                    </option>
                  ))}
                </select>
                {err("mtgTimezone")}
              </Field>
              <Field label="Territory rep" htmlFor={id("mtgRep")}>
                <input id={id("mtgRep")} className="input" value={draft.mtgRep} placeholder={UNASSIGNED} onChange={(e) => set("mtgRep", e.target.value)} autoComplete="off" />
              </Field>
            </div>
            <Field label="Automation interest" htmlFor={id("mtgInterest")}>
              <input id={id("mtgInterest")} className="input" value={draft.mtgInterest} onChange={(e) => set("mtgInterest", e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Meeting notes" htmlFor={id("mtgNotes")}>
              <textarea id={id("mtgNotes")} className="textarea" rows={2} value={draft.mtgNotes} onChange={(e) => set("mtgNotes", e.target.value)} />
            </Field>
          </section>
        ) : null}

        {draft.outcome === "disqualified" ? (
          <Field label="Reason" htmlFor={id("dq")}>
            <input id={id("dq")} className="input" value={draft.dqReason} onChange={(e) => set("dqReason", e.target.value)} autoComplete="off" />
          </Field>
        ) : null}

        <Field label="Notes" htmlFor={id("notes")}>
          <textarea id={id("notes")} className="textarea" rows={2} value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {conversation ? (
          <Field label="What you learned" htmlFor={id("learned")}>
            <textarea id={id("learned")} className="textarea" rows={2} value={draft.learned} onChange={(e) => set("learned", e.target.value)} />
          </Field>
        ) : null}

        <div className="stack-sm">
          <label className="check">
            <input type="checkbox" checked={draft.dnc} onChange={(e) => set("dnc", e.target.checked)} />
            Do not contact this account
          </label>
          {draft.dnc ? (
            <Field label="Do-not-contact reason" htmlFor={id("dncReason")}>
              <input id={id("dncReason")} className="input" value={draft.dncReason} onChange={(e) => set("dncReason", e.target.value)} autoComplete="off" />
            </Field>
          ) : null}
        </div>
      </div>

      <div className={s.saveBar}>
        {/* Inside the sticky bar so a failed save is never out of view; Retry reuses the same idempotency key. */}
        {saveError ? (
          <div className={s.saveError}>
            <ErrorNotice error={`Not saved: ${saveError}`} onRetry={() => void submit()} />
          </div>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={cancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
          {saving ? <Loader2 size={16} className="spin" aria-hidden /> : null}
          {saving ? "Saving…" : "Save & next"}
        </button>
      </div>
    </form>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}
