"use client";
import { BadgeCheck, Download, FilePen, type LucideIcon } from "lucide-react";
import type { HandoffView } from "@/lib/api-types";
import { Pill, type Tone } from "@/components/ui";

const STATUS: Record<HandoffView["status"], { label: string; icon: LucideIcon; tone: Tone }> = {
  draft: { label: "Draft", icon: FilePen, tone: "warn" },
  reviewed: { label: "Reviewed", icon: BadgeCheck, tone: "ok" },
  exported: { label: "Exported", icon: Download, tone: "info" },
};

/** Handoff status as icon + short label (recognizable without color). */
export function HandoffStatus({ status }: { status: HandoffView["status"] }) {
  const v = STATUS[status] ?? STATUS.draft;
  return (
    <Pill tone={v.tone} icon={v.icon}>
      {v.label}
    </Pill>
  );
}
