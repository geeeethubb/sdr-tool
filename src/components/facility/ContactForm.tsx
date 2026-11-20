"use client";
/** "Add or correct contact" — POST /api/facilities/[id]/contacts. Only what the rep enters is saved. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { ICON } from "@/components/ui/icons";
import type { ContactView, FacilityDetail as FacilityDetailData } from "@/lib/api-types";
import type { PhoneKind, RoleCategory } from "@/lib/types";
import { api, ApiClientError } from "@/lib/client/api";
import {
  PHONE_KIND_LABEL,
  ROLE_CATEGORY_LABEL,
  SOURCE_LABEL,
  buildContactRequest,
  contactLabel,
  emptyContactForm,
  formFromContact,
  serverContactErrors,
  type ContactFormErrors,
  type ContactFormState,
} from "./contactModel";
import f from "./facility.module.css";

export function ContactForm({
  facilityId,
  initial,
  contacts,
  onSaved,
  onCancel,
}: {
  facilityId: string;
  initial: ContactFormState;
  /** When given, the rep can pick an existing contact to correct instead of adding a new one. */
  contacts?: ContactView[];
  onSaved: (detail: FacilityDetailData) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const [form, setForm] = useState<ContactFormState>(initial);
  const [errors, setErrors] = useState<ContactFormErrors>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof ContactFormState>(k: K, v: ContactFormState[K]) => setForm((p) => ({ ...p, [k]: v }));
  // Opening the form (or "Correct", which replaces its own button) moves focus — and the view — into it.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("select, input")?.focus();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { body, errors: errs } = buildContactRequest(form);
    setErrors(errs);
    if (!body) return;
    setSaving(true);
    try {
      const detail = await api<FacilityDetailData>(`/api/facilities/${encodeURIComponent(facilityId)}/contacts`, { method: "POST", json: body });
      onSaved(detail);
    } catch (err) {
      setErrors(
        err instanceof ApiClientError && err.status === 400
          ? serverContactErrors(err.details, err.message)
          : { form: err instanceof Error ? err.message : String(err) },
      );
    } finally {
      setSaving(false);
    }
  };

  const id = (k: string) => `${uid}-${k}`;
  return (
    <form ref={formRef} className={f.formBox} onSubmit={submit} noValidate aria-labelledby={id("h")}>
      <h3 id={id("h")}>{form.contactId ? "Correct contact" : "Add contact"}</h3>
      {contacts && contacts.length ? (
        <div className="field" style={{ marginBottom: 10, maxWidth: 360 }}>
          <label htmlFor={id("which")}>Contact</label>
          <select
            id={id("which")}
            className="select"
            value={form.contactId}
            onChange={(e) => {
              const c = contacts.find((x) => x.id === e.target.value);
              setErrors({});
              setForm(c ? formFromContact(c) : emptyContactForm());
            }}
          >
            <option value="">New contact</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {contactLabel(c)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor={id("name")}>Name</label>
          <input
            id={id("name")}
            className="input"
            value={form.fullName}
            onChange={(e) => set("fullName", e.target.value)}
            autoComplete="off"
            aria-invalid={!!errors.fullName || undefined}
            aria-describedby={errors.fullName ? id("name-err") : undefined}
          />
          {errors.fullName ? (
            <span id={id("name-err")} className="error-text">
              {errors.fullName}
            </span>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor={id("title")}>Title</label>
          <input id={id("title")} className="input" value={form.title} onChange={(e) => set("title", e.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor={id("role")}>Role to ask for</label>
          <input
            id={id("role")}
            className="input"
            value={form.targetRole}
            onChange={(e) => set("targetRole", e.target.value)}
            placeholder="e.g. Packaging lead"
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label htmlFor={id("cat")}>Area</label>
          <select id={id("cat")} className="select" value={form.roleCategory} onChange={(e) => set("roleCategory", e.target.value as RoleCategory)}>
            {(Object.keys(ROLE_CATEGORY_LABEL) as RoleCategory[]).map((k) => (
              <option key={k} value={k}>
                {ROLE_CATEGORY_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={id("phone")}>Phone</label>
          <input
            id={id("phone")}
            className="input tnum"
            type="tel"
            inputMode="tel"
            value={form.phone}
            onChange={(e) => set("phone", e.target.value)}
            aria-invalid={!!errors.phone || undefined}
            aria-describedby={errors.phone ? id("phone-err") : undefined}
            autoComplete="off"
          />
          {errors.phone ? (
            <span id={id("phone-err")} className="error-text">
              {errors.phone}
            </span>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor={id("kind")}>Phone type</label>
          <select id={id("kind")} className="select" value={form.phoneKind} onChange={(e) => set("phoneKind", e.target.value as PhoneKind)}>
            {(Object.keys(PHONE_KIND_LABEL) as PhoneKind[]).map((k) => (
              <option key={k} value={k}>
                {PHONE_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={id("email")}>Email</label>
          <input
            id={id("email")}
            className="input"
            type="email"
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            aria-invalid={!!errors.email || undefined}
            aria-describedby={errors.email ? id("email-err") : undefined}
            autoComplete="off"
          />
          {errors.email ? (
            <span id={id("email-err")} className="error-text">
              {errors.email}
            </span>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor={id("src")}>Source</label>
          <select id={id("src")} className="select" value={form.source} onChange={(e) => set("source", e.target.value as ContactFormState["source"])}>
            {(Object.keys(SOURCE_LABEL) as ContactFormState["source"][]).map((k) => (
              <option key={k} value={k}>
                {SOURCE_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field" style={{ marginTop: 10 }}>
        <label htmlFor={id("note")}>Note</label>
        <input id={id("note")} className="input" value={form.note} onChange={(e) => set("note", e.target.value)} autoComplete="off" />
      </div>
      {errors.form ? (
        <p className="error-text" role="alert" style={{ marginTop: 8 }}>
          {errors.form}
        </p>
      ) : null}
      <div className={f.formActions}>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
          Save contact
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}
