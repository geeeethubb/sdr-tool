"use client";
/** Poll GET /api/runs/[id] every 2 s while the run is queued or running; report once when it settles. */
import { useEffect, useRef, useState } from "react";
import type { RunDetail } from "@/lib/api-types";
import { api } from "@/lib/client/api";
import { isRunActive } from "./batchRows";

export function useRunPoll(
  runId: string | null,
  onSettled?: (run: RunDetail) => void,
  opts?: { intervalMs?: number; /** change to poll the same run again (e.g. after a retry) */ restartKey?: number },
) {
  const intervalMs = opts?.intervalMs ?? 2000;
  const restartKey = opts?.restartKey ?? 0;
  const [run, setRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  useEffect(() => {
    if (!runId) {
      setRun(null);
      setError(null);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const tick = async () => {
      try {
        const r = await api<RunDetail>(`/api/runs/${encodeURIComponent(runId)}`);
        if (stopped) return;
        failures = 0;
        setRun(r);
        setError(null);
        if (isRunActive(r)) timer = setTimeout(tick, intervalMs);
        else settledRef.current?.(r);
      } catch (e) {
        if (stopped) return;
        failures += 1;
        setError(e instanceof Error ? e.message : String(e));
        // Keep trying with backoff; the run keeps going on the server.
        timer = setTimeout(tick, Math.min(intervalMs * 2 ** failures, 15000));
      }
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [runId, intervalMs, restartKey]);

  return { run, error };
}
