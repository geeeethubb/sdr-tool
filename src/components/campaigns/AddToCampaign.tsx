"use client";
/**
 * "Add to campaign" for selected facilities (Research match lists, briefs and facility records). Opening the dialog
 * changes nothing: it reads GET /api/campaigns/add-preview (the server's planAdd, decision 3) and shows, per
 * destination, how many facilities will actually be added — held, already-member, linked (same site), outside
 * territory, reference site, do-not-contact, customer and needs-a-number facilities reported in words, never silently
 * dropped. A new campaign is created and filled in ONE request (POST /api/campaigns with facilityIds and a requestKey
 * made once per opening), so a double click or a retry never creates a second campaign and a failure leaves none.
 * The name is prefilled from the source search (else the facility) and editable; the commit says what it does
 * ("Create campaign with 1 facility"). The result stays on screen until dismissed, with Open call queue on that
 * facility's entry. Escape, Cancel or moving focus away close the dialog and keep the caller's selection.
 */
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { ListPlus, Loader2 } from "lucide-react";
import type { AddMembersRequest, AddMembersResponse, AddPlan, AddPreview, CreateCampaignRequest, CreateCampaignWithMembersResponse } from "@/lib/api-types";
import { CAMPAIGN_NAME_MAX } from "@/lib/types";
import { api } from "@/lib/client/api";
import {
  EXISTING_CAMPAIGNS,
  LOADING_PREVIEW,
  NEW_CAMPAIGN_NAME,
  OPEN_CALL_QUEUE,
  addToCampaignLabel,
  addToCampaignTitle,
  alreadyInLabel,
  alreadyThereLabel,
  createCampaignLabel,
  nothingToAddLabel,
} from "@/lib/client/vocabulary";
import { ErrorNotice, Spinner, StatusNote } from "@/components/ui";
import { ICON } from "@/components/ui/icons";
import { addResultLine, cleanCampaignName, heldLines, mappedMessage, planNoteLines, queueFocusId, queueHref } from "./messages";
import s from "./campaigns.module.css";

export interface AddToCampaignProps {
  facilityIds: string[];
  fromSearchId?: string | null;
  onAdded?: (r: AddMembersResponse) => void;
  /** Filled orange by default (the action that selecting results reveals); "secondary" when a screen already has one. */
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
  /** "inline" (default) shows the persistent result right after the button; "none" leaves it to the caller (onAdded + AddResultNote). */
  resultPlacement?: "inline" | "none";
  /**
   * Why these facilities cannot be added (a site held for review, a record linked to another site): the button is
   * shown disabled with this reason beside it in words, instead of offering an add the server would hold back.
   */
  blockedReason?: string | null;
  /* Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md B12, F10, UC3). Absent = today's behavior. */
  /** Prefilled, editable campaign name (decision 3: the source search's stored name, else the facility name). */
  suggestedName?: string | null;
  /** Names the facility and city in the picker title (e.g. a reference site), with an optional note. */
  subject?: { name: string; place: string | null; note: string | null } | null;
  /** "compact" = the selection bar's button. */
  trigger?: "button" | "compact";
}

/** Everything the result note needs from the add response. */
export type AddResult = Pick<AddMembersResponse, "added" | "alreadyPresent" | "held" | "mapped" | "plan" | "alreadyPresentFacilityIds"> & {
  campaign: { id: string; name: string; members?: { facility: { id: string; name: string } }[] };
  /** The canonical facility Open call queue lands on (?f=); derived from the plan when absent. */
  queueFacilityId?: string | null;
};

/**
 * The add result in words, with one next action: Open call queue on that facility's entry. Held facilities are listed
 * by name with the review reason (they were not added); mapped duplicates say which site they were counted as.
 */
export function AddResultNote({ result, onDismiss }: { result: AddResult; onDismiss?: () => void }) {
  const held = heldLines(result.held);
  const mapped = mappedMessage(result);
  return (
    <StatusNote
      tone={held.length ? "warn" : "ok"}
      onDismiss={onDismiss}
      actions={
        <Link href={queueHref(result.campaign.id, queueFocusId(result))} className="strong" data-action="open-queue">
          {OPEN_CALL_QUEUE}
        </Link>
      }
    >
      <p>{addResultLine(result)}</p>
      {held.length ? (
        <>
          <p className="small">Held for review, not added. Confirm each site on its record first:</p>
          <ul className="small" aria-label="Held for review">
            {held.map((h, i) => (
              <li key={`${result.held?.[i]?.facilityId ?? i}`}>{h}</li>
            ))}
          </ul>
        </>
      ) : null}
      {mapped ? <p className="small">{mapped}</p> : null}
    </StatusNote>
  );
}

const POP_W = 380;

function newRequestKey(): string {
  const c = typeof globalThis !== "undefined" ? (globalThis as { crypto?: Crypto }).crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `rk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function AddToCampaign({
  facilityIds,
  fromSearchId,
  onAdded,
  variant = "primary",
  size = "md",
  resultPlacement = "inline",
  blockedReason = null,
  suggestedName = null,
  subject = null,
  trigger = "button",
}: AddToCampaignProps) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const [preview, setPreview] = useState<AddPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ msg: string; retry: () => void } | null>(null);
  const [name, setName] = useState("");
  const [done, setDone] = useState<AddResult | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // One key per opening: a double click or a retry of the same create returns the first result (nothing twice).
  const requestKey = useRef<string>("");
  const inFlight = useRef(false);
  const nameTouched = useRef(false);
  const uid = useId();
  const count = facilityIds.length;
  const compact = trigger === "compact";

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(POP_W, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const below = spaceBelow >= 340 || spaceBelow >= spaceAbove;
    setStyle({
      position: "fixed",
      left,
      width,
      maxHeight: Math.max(180, Math.min(520, (below ? spaceBelow : spaceAbove) - 6)),
      ...(below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }),
    });
  }, []);

  const loadPreview = useCallback(async () => {
    setPreviewError(null);
    try {
      const q = new URLSearchParams({ ids: facilityIds.join(",") });
      if (fromSearchId) q.set("from", fromSearchId);
      const p = await api<AddPreview>(`/api/campaigns/add-preview?${q.toString()}`);
      setPreview(p);
      // The server's suggestion (the stored search name, cut to the limit) wins until the rep types.
      if (!nameTouched.current) setName(cleanCampaignName(p.suggestedName ?? suggestedName) ?? "");
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : String(e));
    }
  }, [facilityIds, fromSearchId, suggestedName]);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setError(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const openPop = () => {
    place();
    requestKey.current = newRequestKey();
    nameTouched.current = false;
    setName(cleanCampaignName(suggestedName) ?? "");
    setPreview(null);
    setError(null);
    setDone(null);
    setOpen(true);
    void loadPreview();
  };

  // Outside click closes; scroll / resize keep the dialog attached to its button.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close(false);
    };
    const onMove = () => place();
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, close, place]);

  // Focus the dialog while the preview loads, then the name field (unless the rep already moved focus inside).
  useEffect(() => {
    const pop = popRef.current;
    if (!open || !pop) return;
    const active = document.activeElement;
    if (active && active !== pop && pop.contains(active)) return;
    if (!preview) {
      pop.focus({ preventScroll: true });
      return;
    }
    // The prefilled name first (Enter commits), else the first campaign that can take the add.
    const first = pop.querySelector<HTMLElement>("input[data-field='campaign-name']") ?? pop.querySelector<HTMLElement>("[data-choice]:not(:disabled)");
    first?.focus({ preventScroll: true });
  }, [open, preview]);

  const finish = (res: AddMembersResponse) => {
    close(true);
    setDone({
      added: res.added,
      alreadyPresent: res.alreadyPresent,
      held: res.held,
      mapped: res.mapped,
      plan: res.plan,
      alreadyPresentFacilityIds: res.alreadyPresentFacilityIds,
      campaign: res.campaign,
      queueFacilityId: queueFocusId({ plan: res.plan, alreadyPresentFacilityIds: res.alreadyPresentFacilityIds, mapped: res.mapped, requested: facilityIds, held: res.held }),
    });
    onAdded?.(res);
  };

  const add = async (campaignId: string) => {
    if (!count || inFlight.current) return;
    inFlight.current = true;
    setBusy(campaignId);
    setError(null);
    try {
      const body: AddMembersRequest = { facilityIds, fromSearchId: fromSearchId ?? null };
      finish(await api<AddMembersResponse>(`/api/campaigns/${encodeURIComponent(campaignId)}/members`, { method: "POST", json: body }));
    } catch (e) {
      setError({ msg: `Not added: ${e instanceof Error ? e.message : String(e)}`, retry: () => void add(campaignId) });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const create = async () => {
    const clean = cleanCampaignName(name);
    if (!clean || !count || inFlight.current) return;
    inFlight.current = true;
    setBusy("new");
    setError(null);
    try {
      const body: CreateCampaignRequest = { name: clean, facilityIds, fromSearchId: fromSearchId ?? null, requestKey: requestKey.current };
      // 201 created, or 200 with created: false for a replayed key: the same success note either way.
      finish(await api<CreateCampaignWithMembersResponse>("/api/campaigns", { method: "POST", json: body }));
    } catch (e) {
      // Same key on Retry: if the first request did reach the server, the retry returns that campaign.
      setError({ msg: `Campaign not created: ${e instanceof Error ? e.message : String(e)}`, retry: () => void create() });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const onPopKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = Array.from(popRef.current?.querySelectorAll<HTMLElement>("[data-choice]") ?? []);
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (i < 0) return;
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };

  // Focus leaving the dialog (Tab past its last control, or to another part of the page) closes it; focus moving
  // inside it (its own Retry) does not. The caller's selection is never touched.
  const onPopBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (!next) return;
    if (popRef.current?.contains(next) || triggerRef.current?.contains(next)) return;
    close(false);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`btn ${variant === "primary" && !blockedReason ? "btn-primary" : ""} ${size === "sm" || compact ? "btn-sm" : ""}`}
        disabled={count === 0 || !!blockedReason}
        aria-describedby={blockedReason ? `${uid}-blocked` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${uid}-pop` : undefined}
        data-trigger={compact ? "compact" : undefined}
        onClick={() => (open ? close(false) : openPop())}
      >
        <ListPlus size={ICON} aria-hidden />
        Add to campaign
      </button>
      {blockedReason ? (
        <span id={`${uid}-blocked`} className={s.blocked} data-field="add-blocked">
          {blockedReason}
        </span>
      ) : null}

      {open ? (
        <div
          ref={popRef}
          id={`${uid}-pop`}
          role="dialog"
          aria-labelledby={`${uid}-title`}
          className={s.pop}
          style={style}
          onKeyDown={onPopKey}
          onBlur={onPopBlur}
          tabIndex={-1}
          data-field="campaign-dialog"
        >
          <CampaignPicker
            titleId={`${uid}-title`}
            nameId={`${uid}-name`}
            count={count}
            subject={subject}
            preview={preview}
            previewError={previewError}
            onRetryPreview={() => void loadPreview()}
            name={name}
            onName={(v) => {
              nameTouched.current = true;
              setName(v);
            }}
            busy={busy}
            onAdd={(id) => void add(id)}
            onCreate={() => void create()}
            onCancel={() => close(true)}
            error={error}
          />
        </div>
      ) : null}

      {done && resultPlacement === "inline" ? <AddResultNote result={done} onDismiss={() => setDone(null)} /> : null}
    </>
  );
}

export interface CampaignPickerProps {
  titleId: string;
  nameId: string;
  count: number;
  subject?: AddToCampaignProps["subject"];
  preview: AddPreview | null;
  previewError?: string | null;
  onRetryPreview?: () => void;
  name: string;
  onName: (v: string) => void;
  busy: string | null;
  onAdd: (campaignId: string) => void;
  onCreate: () => void;
  onCancel: () => void;
  error?: { msg: string; retry: () => void } | null;
}

/**
 * The dialog body (presentational): title naming what is added, the planned add per existing campaign (or a link to
 * the queue entry when everything is already there), the noted groups in words, then the new-campaign name and the
 * explicit commit. Nothing is clickable until the preview has loaded, so no count is ever guessed.
 */
export function CampaignPicker(p: CampaignPickerProps) {
  const pv = p.preview;
  const single = pv?.newCampaign.facilities.length === 1 ? pv.newCampaign.facilities[0] : null;
  const title = p.subject ? addToCampaignTitle(1, p.subject.name) : addToCampaignTitle(p.count, single?.name ?? null);
  const subjectLine = p.subject ? [p.subject.place, p.subject.note].filter(Boolean).join(" · ") : null;
  const plan = pv?.newCampaign ?? null;
  const willAdd = plan?.willAdd ?? 0;
  const notes = plan ? planNoteLines(plan, p.count) : [];
  const held = plan ? heldLines(plan.held) : [];
  const mapped = plan?.mapped.length ? mappedMessage({ mapped: plan.mapped, campaign: { members: plan.facilities.map((f) => ({ facility: { id: f.canonicalId, name: f.name } })) } }) : null;
  const clean = cleanCampaignName(p.name);
  let rows: ReactNode = null;
  if (pv && pv.campaigns.length) {
    rows = (
      <section aria-labelledby={`${p.titleId}-existing`}>
        <p id={`${p.titleId}-existing`} className={s.popSection}>
          {EXISTING_CAMPAIGNS}
        </p>
        <ul className={s.choices} aria-label="Campaigns">
          {pv.campaigns.map((c) => (
            <li key={c.campaignId}>
              <CampaignChoice plan={c} busy={p.busy} onAdd={p.onAdd} />
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <>
      <div className={s.popHead}>
        <p id={p.titleId} className={s.popTitle}>
          {title}
        </p>
        {subjectLine ? <p className={s.popSub}>{subjectLine}</p> : null}
      </div>
      {p.previewError ? (
        <div className={s.popPad}>
          <ErrorNotice error={`Could not check what will be added: ${p.previewError}`} onRetry={p.onRetryPreview} />
        </div>
      ) : null}
      {!pv && !p.previewError ? (
        <div className={s.popPad}>
          <Spinner label={LOADING_PREVIEW} />
        </div>
      ) : null}
      {pv ? (
        <>
          {notes.length || held.length || mapped ? (
            <div className={s.preview} data-field="add-preview">
              {notes.map((n) => (
                <p key={n}>{n}</p>
              ))}
              {held.length ? (
                <>
                  <p>Held for review, not added:</p>
                  <ul aria-label="Held for review">
                    {held.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </>
              ) : null}
              {mapped ? <p>{mapped}</p> : null}
            </div>
          ) : null}
          {rows}
          <form
            className={s.newForm}
            onSubmit={(e) => {
              e.preventDefault();
              if (willAdd > 0 && clean && !p.busy) p.onCreate();
            }}
          >
            <label htmlFor={p.nameId} className="label">
              {NEW_CAMPAIGN_NAME}
            </label>
            <input
              id={p.nameId}
              className="input"
              data-field="campaign-name"
              value={p.name}
              onChange={(e) => p.onName(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="Campaign name"
              autoComplete="off"
              maxLength={CAMPAIGN_NAME_MAX}
            />
            <div className={s.newRow}>
              <button type="submit" className="btn btn-primary" data-action="create-campaign" disabled={!!p.busy || willAdd === 0 || !clean}>
                {p.busy === "new" ? <Loader2 size={ICON} className="spin" aria-hidden /> : null}
                {createCampaignLabel(willAdd)}
              </button>
              <button type="button" className="btn btn-ghost" onClick={p.onCancel}>
                Cancel
              </button>
            </div>
            {plan && willAdd === 0 ? (
              <p className={s.nothing} data-field="nothing-to-add">
                {nothingToAddLabel(plan)}
              </p>
            ) : null}
          </form>
        </>
      ) : (
        <div className={s.newRow} style={{ padding: "0 12px 12px" }}>
          <button type="button" className="btn btn-ghost" onClick={p.onCancel}>
            Cancel
          </button>
        </div>
      )}
      {p.error ? (
        <div className={s.popPad}>
          <ErrorNotice error={p.error.msg} onRetry={p.error.retry} />
        </div>
      ) : null}
    </>
  );
}

/** One existing campaign: "Add 2 to <name>" (+ "1 already in this campaign"), or the queue entry when all are there. */
function CampaignChoice({ plan, busy, onAdd }: { plan: AddPlan & { campaignId: string; name: string }; busy: string | null; onAdd: (id: string) => void }) {
  if (plan.willAdd === 0 && plan.alreadyPresent > 0 && plan.held.length === 0) {
    return (
      <Link href={queueHref(plan.campaignId, plan.alreadyPresentFacilityIds[0] ?? null)} className={s.choice} data-field="already-in" data-campaign-id={plan.campaignId}>
        <span className={s.choiceName}>{alreadyInLabel(plan.name)}</span>
      </Link>
    );
  }
  return (
    <button
      type="button"
      className={s.choice}
      data-choice=""
      data-action="add-to-campaign"
      data-campaign-id={plan.campaignId}
      disabled={!!busy || plan.willAdd === 0}
      onClick={() => onAdd(plan.campaignId)}
    >
      <span className={s.choiceText}>
        <span className={s.choiceName}>{plan.willAdd > 0 ? addToCampaignLabel(plan.willAdd, plan.name) : plan.name}</span>
        {plan.willAdd === 0 ? (
          <span className={s.choiceSub}>{nothingToAddLabel(plan)}</span>
        ) : plan.alreadyPresent > 0 ? (
          <span className={s.choiceSub}>{alreadyThereLabel(plan.alreadyPresent)}</span>
        ) : null}
      </span>
      {busy === plan.campaignId ? <Loader2 size={ICON} className="spin" aria-label="Adding" /> : null}
    </button>
  );
}
