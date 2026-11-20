"use client";
import { useEffect, useState } from "react";
import { localClock } from "@/lib/client/format";

/**
 * Live wall clock in the given zone, e.g. "9:42 AM PT". Updates every 15 s. `label` names whose clock it is: "Site time"
 * for the facility's own zone (the line may ring elsewhere), "Local time" only for the route's documented clock.
 */
export function LocalClock({
  timeZone,
  className,
  label = "Local time",
  showLabel = false,
}: {
  timeZone: string;
  className?: string;
  label?: string;
  /** Show whose clock it is on screen ("Site time 9:01 PM PT"), not only to screen readers and on hover. */
  showLabel?: boolean;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  let text: string;
  try {
    text = localClock(timeZone, now).replace(/[  ]/g, " ");
  } catch {
    text = "";
  }
  if (!text) return null;
  return (
    <time className={`tnum ${className ?? ""}`} dateTime={now.toISOString()} title={`${label} (${timeZone})`}>
      {showLabel ? <span>{label} </span> : <span className="sr-only">{label} </span>}
      {text}
    </time>
  );
}
