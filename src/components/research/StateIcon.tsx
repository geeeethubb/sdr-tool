"use client";
/** Outline icon per research state. Shape + label carry the meaning; color only reinforces it. */
import {
  Archive,
  Ban,
  Circle,
  CircleDashed,
  CircleSlash,
  Clock,
  FileText,
  Hourglass,
  KeyRound,
  ListChecks,
  LoaderCircle,
  MapPin,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";
import { ICON, ICON_LG } from "@/components/ui/icons";
import type { CellIcon, CellTone } from "./batchRows";
import type { StatusLabel } from "./labels";
import s from "./research.module.css";

const ICONS: Record<CellIcon, LucideIcon> = {
  ready: Circle,
  queued: Clock,
  running: LoaderCircle,
  brief: FileText,
  pick: MapPin,
  setup: KeyRound,
  pending: CircleDashed,
  retry: RotateCcw,
  waiting: Hourglass,
  blocked: Ban,
  matches: ListChecks,
  empty: CircleSlash,
  partial: Archive,
};

export function StateIcon({ icon, tone, size = ICON_LG, plain }: { icon: CellIcon; tone: CellTone; size?: number; plain?: boolean }) {
  const Icon = ICONS[icon];
  const toneClass = plain ? "" : (s[`tone_${tone}`] ?? "");
  return <Icon size={size} aria-hidden className={`${s.stateIcon} ${toneClass} ${icon === "running" ? "spin" : ""}`} />;
}

/** Pill with the state's icon + short label (status never relies on color alone). */
export function StatusPill({ status, title }: { status: StatusLabel; title?: string }) {
  return (
    <span className={`pill pill-${status.tone}`} title={title}>
      <StateIcon icon={status.icon} tone={status.tone} size={ICON} plain />
      {status.label}
    </span>
  );
}
