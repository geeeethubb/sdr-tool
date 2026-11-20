/**
 * Test shim for `next/navigation` in the browser harness (tests/browser-harness.ts). Like Next's app router, native
 * history.pushState / replaceState / popstate update useSearchParams and usePathname.
 */
import { useMemo, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
for (const k of ["pushState", "replaceState"] as const) {
  const orig = window.history[k].bind(window.history);
  window.history[k] = (...args: Parameters<History["pushState"]>) => {
    orig(...args);
    emit();
  };
}
window.addEventListener("popstate", emit);

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname, () => "/");
}

export function useRouter() {
  return {
    push: (url: string) => window.history.pushState(null, "", url),
    replace: (url: string) => window.history.replaceState(null, "", url),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    refresh: () => {},
    prefetch: () => {},
  };
}
