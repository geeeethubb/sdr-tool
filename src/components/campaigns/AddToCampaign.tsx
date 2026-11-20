"use client";
/**
 * "Add to campaign" for selected facilities (used by Research, briefs and facility records). Opens a small dialog:
 * pick an existing campaign or create one by name, then POST /api/campaigns/[id]/members (idempotent: the same site
 * is added once; facilities that need review are held back by the server, and linked duplicates map to their
 * canonical facility). The result stays on screen until dismissed (no timeout): the actual added / already-present /
 * held counts, each held facility with its reason, any mapped duplicates, and a link to that campaign's call queue.
 * Membership never changes silently.
 */
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { ListPlus, Loader2, Plus } from "lucide-react";
import type { AddMembersRequest, AddMembersResponse, CampaignSummary, CampaignView, CreateCampaignRequest } from "@/lib/api-types";
import { api } from "@/lib/client/api";
import { plural } from "@/lib/client/format";
import { ErrorNotice, Spinner, StatusNote } from "@/components/ui";
import { addResultLine, cleanCampaignName, heldLines, mappedMessage, sortCampaigns } from "./messages";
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
}

/** Everything the result note needs from the add response. */
export type AddResult = Pick<AddMembersResponse, "added" | "alreadyPresent" | "held" | "mapped"> & {
  campaign: { id: string; name: string; members?: { facility: { id: string; name: string } }[] };
};

/**
 * The add result in words, with one next action: Open call queue for that campaign. Held facilities are listed by
 * name with the review reason (they were not added); mapped duplicates say which site they were counted as.
 */
export function AddResultNote({ result, onDismiss }: { result: AddResult; onDismiss?: () => void }) {
  const held = heldLines(result.held);
  const mapped = mappedMessage(result);
  return (
    <StatusNote
      tone={held.length ? "warn" : "ok"}
      onDismiss={onDismiss}
      actions={
        <Link href={`/campaigns/${encodeURIComponent(result.campaign.id)}`} className="strong">
          Open call queue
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

const POP_W = 320;

export function AddToCampaign({ facilityIds, fromSearchId, onAdded, variant = "primary", size = "md", resultPlacement = "inline", blockedReason = null }: AddToCampaignProps) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ msg: string; retry: () => void } | null>(null);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  const [done, setDone] = useState<AddResult | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const count = facilityIds.length;

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(POP_W, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const below = spaceBelow >= 300 || spaceBelow >= spaceAbove;
    setStyle({
      position: "fixed",
      left,
      width,
      maxHeight: Math.max(160, Math.min(420, (below ? spaceBelow : spaceAbove) - 6)),
      ...(below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }),
    });
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setCampaigns(sortCampaigns(await api<CampaignSummary[]>("/api/campaigns")));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setError(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const openPop = () => {
    place();
    setOpen(true);
    setCampaigns(null);
    setError(null);
    setCreated(null);
    void load();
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

  // Focus the dialog while campaigns load, then the first choice (unless Nick already moved focus inside).
  useEffect(() => {
    const pop = popRef.current;
    if (!open || !pop) return;
    const active = document.activeElement;
    if (active && active !== pop && pop.contains(active)) return;
    if (!campaigns) {
      pop.focus({ preventScroll: true });
      return;
    }
    const first = pop.querySelector<HTMLElement>("[data-choice]:not(:disabled), input");
    first?.focus({ preventScroll: true });
  }, [open, campaigns]);

  const add = async (campaignId: string) => {
    if (!count) return;
    setBusy(campaignId);
    setError(null);
    try {
      const body: AddMembersRequest = { facilityIds, fromSearchId: fromSearchId ?? null };
      const res = await api<AddMembersResponse>(`/api/campaigns/${encodeURIComponent(campaignId)}/members`, { method: "POST", json: body });
      close(true);
      setDone({ added: res.added, alreadyPresent: res.alreadyPresent, held: res.held, mapped: res.mapped, campaign: res.campaign });
      onAdded?.(res);
    } catch (e) {
      setError({ msg: `Not added: ${e instanceof Error ? e.message : String(e)}`, retry: () => void add(campaignId) });
    } finally {
      setBusy(null);
    }
  };

  const createAndAdd = async () => {
    // A campaign created on a failed attempt is reused, never created twice.
    if (created) return add(created.id);
    const clean = cleanCampaignName(name);
    if (!clean) return;
    setBusy("new");
    setError(null);
    try {
      const body: CreateCampaignRequest = { name: clean };
      const c = await api<CampaignView>("/api/campaigns", { method: "POST", json: body });
      setCreated({ id: c.id, name: c.name });
      setName("");
      await add(c.id);
    } catch (e) {
      setBusy(null);
      setError({ msg: `Campaign not created: ${e instanceof Error ? e.message : String(e)}`, retry: () => void createAndAdd() });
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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`btn ${variant === "primary" && !blockedReason ? "btn-primary" : ""} ${size === "sm" ? "btn-sm" : ""}`}
        disabled={count === 0 || !!blockedReason}
        aria-describedby={blockedReason ? `${uid}-blocked` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${uid}-pop` : undefined}
        onClick={() => (open ? close(false) : openPop())}
      >
        <ListPlus size={size === "sm" ? 15 : 16} aria-hidden />
        Add to campaign
      </button>
      {blockedReason ? (
        <span id={`${uid}-blocked`} className={s.blocked} data-field="add-blocked">
          {blockedReason}
        </span>
      ) : null}

      {open ? (
        <div ref={popRef} id={`${uid}-pop`} role="dialog" aria-labelledby={`${uid}-title`} className={s.pop} style={style} onKeyDown={onPopKey} tabIndex={-1}>
          <p id={`${uid}-title`} className={s.popTitle}>
            Add {plural(count, "facility", "facilities")}
          </p>
          {loadError ? <ErrorNotice error={loadError} onRetry={() => void load()} /> : null}
          {!campaigns && !loadError ? (
            <div className={s.popPad}>
              <Spinner label="Loading campaigns" />
            </div>
          ) : null}
          {campaigns && campaigns.length ? (
            <ul className={s.choices} aria-label="Campaigns">
              {campaigns.map((c) => (
                <li key={c.id}>
                  <button type="button" className={s.choice} data-choice="" disabled={!!busy} onClick={() => void add(c.id)}>
                    <span className={s.choiceName}>{c.name}</span>
                    <span className="tnum faint">{busy === c.id ? <Loader2 size={14} className="spin" aria-label="Adding" /> : plural(c.memberCount, "site")}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <form
            className={s.newForm}
            onSubmit={(e) => {
              e.preventDefault();
              void createAndAdd();
            }}
          >
            <label htmlFor={`${uid}-name`} className="label">
              New campaign
            </label>
            <div className={s.newRow}>
              <input
                id={`${uid}-name`}
                className="input"
                value={created ? created.name : name}
                onChange={(e) => {
                  setCreated(null);
                  setName(e.target.value);
                }}
                placeholder="Campaign name"
                autoComplete="off"
                maxLength={120}
              />
              <button type="submit" className="btn" disabled={!!busy || (!created && !cleanCampaignName(name))}>
                {busy === "new" ? <Loader2 size={14} className="spin" aria-hidden /> : <Plus size={14} aria-hidden />}
                Create
              </button>
            </div>
          </form>
          {error ? (
            <div className={s.popPad}>
              <ErrorNotice error={error.msg} onRetry={error.retry} />
            </div>
          ) : null}
        </div>
      ) : null}

      {done && resultPlacement === "inline" ? <AddResultNote result={done} onDismiss={() => setDone(null)} /> : null}
    </>
  );
}
