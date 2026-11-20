"use client";
/**
 * Contacts & routes on the facility detail. Each route shows its type, origin (published, rep-confirmed, …) and
 * dated source, and keeps its original type visible when the credibility review re-typed it. Contacts carry their
 * name status ("Name needs review", "First name only", "Role to ask for (no name published)"); a malformed name is
 * never recommended until the rep confirms it or uses the suggested name. Retired routes stay visible, struck
 * through with their reason. Retire / Restore go through PATCH /api/routes/[id]; a confirmed-disconnected number
 * cannot be restored silently.
 */
import { useEffect, useId, useReducer, useRef, useState } from "react";
import { ChevronRight, LoaderCircle, Mail, Pencil, Phone, RotateCcw, UserPlus, Globe } from "lucide-react";
import type { ContactView, EvidenceView, FacilityDetail as FacilityDetailData, RouteView, UpdateRouteRequest } from "@/lib/api-types";
import { ROUTE_BASIS_LABEL, ROUTE_DETAILS, ROUTE_TYPE_HELP, ROUTE_TYPE_LABEL, fmtDateWithYear } from "@/lib/client/vocabulary";
import { api } from "@/lib/client/api";
import { EvidenceBadge, Pill, ProvenanceBadge } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { ContactForm } from "./ContactForm";
import {
  ROLE_CATEGORY_LABEL,
  canRestore,
  contactLabel,
  restoreAffectsEveryone,
  emptyContactForm,
  formFromContact,
  phoneKindToShow,
  retiredReasonLabel,
  routeLabelToShow,
  routesFor,
} from "./contactModel";
import { ROUTE_DETAILS_CLOSED, contactNameActions, contactNameLabel, routeBasis, routeDatesText, routeDetailsReducer, routeReclassifiedText } from "./facilityModel";
import { DecisionButton } from "./ReviewBanner";
import f from "./facility.module.css";

type RetireReason = NonNullable<UpdateRouteRequest["reason"]>;

function RouteRow({ route, forContact, onChanged, evidence }: { route: RouteView; forContact: boolean; onChanged: () => void; evidence: readonly EvidenceView[] }) {
  const uid = useId();
  // Route details is open/closed by the rep alone (onToggle mirrors it); the confirmation never opens or closes it, so
  // Cancel or a saved change cannot snap it shut. Focus then returns inside it (routeDetailsReducer).
  const [details, dispatch] = useReducer(routeDetailsReducer, ROUTE_DETAILS_CLOSED);
  const confirming = details.confirming;
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState<RetireReason>(forContact ? "wrong_person" : "manual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retired = route.status === "retired";

  useEffect(() => {
    if (!details.focus || busy) return;
    // The control named by the last step (routeDetailsReducer); the disclosure's own summary when it is not there.
    const target =
      details.focus === "confirm"
        ? confirmRef.current?.querySelector<HTMLElement>("select, button:not([disabled])")
        : details.focus === "submit"
          ? confirmRef.current?.querySelector<HTMLElement>("button[data-confirm-submit]:not([disabled])")
          : details.focus === "action"
            ? actionsRef.current?.querySelector<HTMLElement>("button:not([disabled])")
            : null;
    (target ?? detailsRef.current?.querySelector<HTMLElement>("summary"))?.focus();
    dispatch({ type: "focused" });
  }, [details.focus, busy]);

  const patch = async (body: UpdateRouteRequest) => {
    setBusy(true);
    setError(null);
    try {
      await api<RouteView>(`/api/routes/${encodeURIComponent(route.id)}`, { method: "PATCH", json: body });
      dispatch({ type: "saved" });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      dispatch({ type: "failed" });
    } finally {
      setBusy(false);
    }
  };

  const Icon = route.phone ? Phone : route.email ? Mail : Globe;
  const main = route.phone ? (
    <>
      {route.phone.display}
      {route.phone.extension ? <span className="small"> ext. {route.phone.extension}</span> : null}
    </>
  ) : route.email ? (
    route.email
  ) : route.webUrl ? (
    route.webUrl
  ) : (
    "—"
  );
  const kind = phoneKindToShow(route);
  const label = routeLabelToShow(route);
  const basis = routeBasis(route);
  const dates = routeDatesText({ ...route, sourceDate: route.sourceDate ?? route.phone?.sourceDate ?? null }, evidence);
  const reclassified = routeReclassifiedText(route);
  const http = route.sourceUrl && /^https?:\/\//i.test(route.sourceUrl) ? route.sourceUrl : null;

  return (
    <li className={`${f.route} ${retired ? f.routeRetired : ""}`} data-route-type={route.routeType}>
      <div style={{ minWidth: 0 }}>
        <div className="inline" style={{ gap: 6, flexWrap: "nowrap" }}>
          <Icon size={ICON} aria-hidden style={{ flex: "none" }} />
          <span className={f.routeMain}>
            {retired ? <span className="sr-only">Retired: </span> : null}
            {main}
          </span>
        </div>
        <div className={f.routeMeta}>
          <span className="strong">{ROUTE_TYPE_LABEL[route.routeType]}</span>
          {kind ? <span>{kind}</span> : null}
          {label ? <span>{label}</span> : null}
          <span>{ROUTE_BASIS_LABEL[basis]}</span>
          {route.phone?.status === "disconnected" ? <span>Number disconnected</span> : null}
          {retired ? (
            <span>
              {retiredReasonLabel(route.retiredReason)}
              {route.retiredAt ? ` · ${fmtDateWithYear(route.retiredAt)}` : ""}
            </span>
          ) : null}
          {!retired && !route.callable && route.phone ? <span>Not callable</span> : null}
        </div>
      </div>
      <div className={f.routeActions}>
        <ProvenanceBadge provenance={route.provenance} />
      </div>
      {/* Route details (B20): the full citation, a re-typed route's history, what the type means and the corrections.
          A disclosure (chevron drawn in CSS), not a link. */}
      <details className={f.routeDetails} open={details.open} onToggle={(e) => dispatch({ type: "toggle", open: e.currentTarget.open })} data-field="route-details" ref={detailsRef}>
        <summary>{ROUTE_DETAILS}</summary>
        <div className={f.routeDetailsBody}>
          {dates ? (
            <p className="tnum">
              {http ? (
                <a href={http} target="_blank" rel="noopener noreferrer nofollow" className={f.inlineLink} title={http}>
                  {dates}
                  <span className="sr-only"> (source, opens in new tab)</span>
                </a>
              ) : (
                dates
              )}
            </p>
          ) : null}
          {reclassified ? <p className={f.reclassified}>{reclassified}</p> : null}
          <p className={f.hint}>{ROUTE_TYPE_HELP[route.routeType]}</p>
          {!confirming ? (
            <div className={f.routeDetailActions} ref={actionsRef}>
              {retired && canRestore(route) ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => (restoreAffectsEveryone(route) ? dispatch({ type: "confirm", kind: "restore" }) : void patch({ status: "active" }))}
                  disabled={busy}
                >
                  {busy ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : <RotateCcw size={ICON} aria-hidden />}
                  Restore
                </button>
              ) : null}
              {!retired ? (
                <button type="button" className="btn btn-sm btn-danger" onClick={() => dispatch({ type: "confirm", kind: "retire" })}>
                  Retire
                </button>
              ) : null}
            </div>
          ) : null}
          {confirming === "restore" && retired ? (
            <div className={f.retireBox} ref={confirmRef}>
              <span className="small">Restores {route.phone?.display ?? "this number"} for every contact.</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void patch({ status: "active" })} disabled={busy} data-confirm-submit="">
                {busy ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
                Restore number
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => dispatch({ type: "cancel" })} disabled={busy}>
                Cancel
              </button>
            </div>
          ) : null}
          {confirming === "retire" && !retired ? (
            <div className={f.retireBox} ref={confirmRef}>
              <div className="field">
                <label htmlFor={`${uid}-reason`}>Why</label>
                <select id={`${uid}-reason`} className="select" value={reason} onChange={(e) => setReason(e.target.value as RetireReason)}>
                  {forContact ? <option value="wrong_person">Wrong person (this pairing only)</option> : null}
                  {route.phone ? <option value="disconnected">Number disconnected (everyone)</option> : null}
                  <option value="manual">Other</option>
                </select>
              </div>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => void patch({ status: "retired", reason })} disabled={busy} data-confirm-submit="">
                {busy ? <LoaderCircle size={ICON} className="spin" aria-hidden /> : null}
                Retire route
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => dispatch({ type: "cancel" })} disabled={busy}>
                Cancel
              </button>
            </div>
          ) : null}
        </div>
      </details>
      {error ? (
        <p className="error-text" role="alert" style={{ gridColumn: "1 / -1" }}>
          {error}
        </p>
      ) : null}
    </li>
  );
}

function ContactBlock({
  contact,
  routes,
  evidence,
  onEdit,
  onChanged,
}: {
  contact: ContactView;
  routes: RouteView[];
  evidence: readonly EvidenceView[];
  onEdit: () => void;
  onChanged: () => void;
}) {
  const inactive = contact.status !== "active";
  const nameNote = contactNameLabel(contact);
  const actions = contactNameActions(contact);
  const [done, setDone] = useState<string | null>(null);
  return (
    <div className={f.contact} data-name-status={contact.nameStatus ?? undefined}>
      <div className={f.contactHead}>
        <div style={{ minWidth: 0 }}>
          <div className={f.contactName} style={inactive ? { textDecoration: "line-through" } : undefined}>
            {contactLabel(contact)}
          </div>
          <div className={f.contactSub}>
            {[
              contact.fullName && contact.targetRole && contact.targetRole !== contact.title ? `Ask for: ${contact.targetRole}` : null,
              ROLE_CATEGORY_LABEL[contact.roleCategory],
              contact.referredBy ? `Referred by ${contact.referredBy}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <div className="inline" style={{ gap: 6 }}>
          {nameNote ? (
            <span className={`${f.nameNote} ${contact.nameStatus === "needs_review" || contact.nameStatus === "rejected" ? f.nameNoteWarn : ""}`}>{nameNote}</span>
          ) : null}
          {contact.status === "left_company" ? <Pill tone="bad">Left company</Pill> : null}
          {contact.status === "retired" ? <Pill tone="neutral">Retired</Pill> : null}
          {contact.evidenceStatus ? <EvidenceBadge status={contact.evidenceStatus} /> : null}
          {contact.provenance === "call" && contact.evidenceStatus === "call_confirmed" ? null : <ProvenanceBadge provenance={contact.provenance} />}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onEdit}
            aria-label={`Correct ${contactLabel(contact)}`}
            data-correct-contact={contact.id}
          >
            <Pencil size={ICON} aria-hidden />
            Correct
          </button>
        </div>
      </div>
      {contact.nameStatus === "needs_review" || contact.nameStatus === "rejected" ? (
        <div className={f.nameReview}>
          <p className="small">
            {contact.nameReviewReason ?? (contact.nameStatus === "rejected" ? "The review found this is not a person." : "This name may be text from the page rather than a person.")}
            {contact.nameStatus === "needs_review" && contact.suggestedName ? (
              <>
                {" "}
                Suggested name: <span className="strong">{contact.suggestedName}</span>
              </>
            ) : null}
          </p>
          {actions.length ? (
            <div className="inline" role="group" aria-label={`Name review for ${contactLabel(contact)}`}>
              {actions.map((a) => (
                <DecisionButton
                  key={a.id}
                  action={a}
                  onDone={(msg) => {
                    setDone(msg);
                    onChanged();
                  }}
                />
              ))}
            </div>
          ) : null}
          {done ? (
            <p className="small" role="status">
              {done}
            </p>
          ) : null}
        </div>
      ) : null}
      {contact.email && !routes.some((r) => r.email === contact.email) ? (
        <p className="small inline" style={{ marginTop: 6, gap: 6 }}>
          <Mail size={ICON} aria-hidden />
          {contact.email}
        </p>
      ) : null}
      {routes.length ? (
        <ul className={f.routes} aria-label={`Routes for ${contactLabel(contact)}`}>
          {routes.map((r) => (
            <RouteRow key={r.id} route={r} forContact onChanged={onChanged} evidence={evidence} />
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ marginTop: 6 }}>
          No route for this contact.
        </p>
      )}
    </div>
  );
}

export function ContactsRoutes({
  detail,
  onReplace,
  onChanged,
}: {
  detail: FacilityDetailData;
  /** The contacts endpoint returns the whole refreshed detail. */
  onReplace: (d: FacilityDetailData) => void;
  /** Reload after a route change (a disconnected number can affect other routes) or a name decision. */
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const facilityRoutes = routesFor(detail, null);
  const evidence = detail.evidence ?? [];
  const order = (c: ContactView) => (c.status === "active" ? 0 : 1);
  const sorted = [...detail.contacts].sort((a, b) => order(a) - order(b));
  // A "contact" the review found is not a person (a place name, a page phrase) stays on record but out of the list.
  const contacts = sorted.filter((c) => c.nameStatus !== "rejected");
  const notPeople = sorted.filter((c) => c.nameStatus === "rejected");
  const editingContact = editing && editing !== "new" ? detail.contacts.find((c) => c.id === editing) ?? null : null;

  // Closing a form unmounts the focused control: send focus back to the button that opened it (not <body>).
  const sectionRef = useRef<HTMLElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (!refocus) return;
    const target =
      refocus === "new"
        ? addRef.current
        : [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>("[data-correct-contact]") ?? [])].find((b) => b.dataset.correctContact === refocus);
    (target ?? addRef.current)?.focus();
    setRefocus(null);
  }, [refocus]);
  const close = () => {
    setRefocus(editing);
    setEditing(null);
  };
  const saved = (d: FacilityDetailData) => {
    close();
    onReplace(d);
  };

  const renderContact = (c: ContactView) =>
    editing === c.id && editingContact ? (
      <ContactForm key={c.id} facilityId={detail.facility.id} initial={formFromContact(editingContact)} onSaved={saved} onCancel={close} />
    ) : (
      <ContactBlock key={c.id} contact={c} routes={routesFor(detail, c.id)} evidence={evidence} onEdit={() => setEditing(c.id)} onChanged={onChanged} />
    );

  return (
    <section className={f.sec} aria-labelledby="contacts-h" ref={sectionRef}>
      <div className={f.secHead}>
        <h2 id="contacts-h" className={f.secTitle}>
          Contacts & routes
        </h2>
        <button ref={addRef} type="button" className="btn btn-sm" onClick={() => setEditing("new")} aria-expanded={editing === "new"}>
          <UserPlus size={ICON} aria-hidden />
          Add or correct contact
        </button>
      </div>

      {/* Right under its button, so opening it is visible (ContactForm also moves focus into it). */}
      {editing === "new" ? (
        <div style={{ marginBottom: 12 }}>
          <ContactForm facilityId={detail.facility.id} initial={emptyContactForm()} contacts={detail.contacts} onSaved={saved} onCancel={close} />
        </div>
      ) : null}

      {facilityRoutes.length ? (
        <>
          <h3 className={f.subhead}>Facility lines</h3>
          <ul className={f.routes} style={{ marginTop: 0, marginBottom: 12 }} aria-label="Facility lines">
            {facilityRoutes.map((r) => (
              <RouteRow key={r.id} route={r} forContact={false} onChanged={onChanged} evidence={evidence} />
            ))}
          </ul>
        </>
      ) : null}

      {contacts.length === 0 && facilityRoutes.length === 0 ? <p className="small muted">No contact or phone route yet.</p> : null}

      {contacts.map(renderContact)}

      {notPeople.length ? (
        <details className={f.subDisc}>
          <summary>
            <ChevronRight size={ICON} aria-hidden className={f.chevron} />
            Not shown as contacts ({notPeople.length})
          </summary>
          <div className={f.subDiscBody}>
            <p className="small muted">The review found these are not people (for example a place name). They stay on record and can be corrected.</p>
            {notPeople.map(renderContact)}
          </div>
        </details>
      ) : null}
    </section>
  );
}
