import { useSyncExternalStore } from "react";

import { useAdvancedMode } from "./interface-mode";

export const SHOW_THREADS_KEY = "omb-show-threads";

let sessionChoice: boolean | undefined;
const listeners = new Set<() => void>();

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** Only a "1" the person saved: the sidebar lists threads once they are asked for. */
export function threadsChosenOn(): boolean {
  if (sessionChoice !== undefined) return sessionChoice;
  try {
    return storage()?.getItem(SHOW_THREADS_KEY) === "1";
  } catch {
    return false;
  }
}

function notify() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key !== SHOW_THREADS_KEY && event.key !== null) return;
  if (event.storageArea && event.storageArea !== storage()) return;
  sessionChoice = undefined;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function setShowThreads(enabled: boolean): void {
  sessionChoice = enabled;
  try {
    storage()?.setItem(SHOW_THREADS_KEY, enabled ? "1" : "0");
  } catch {
  }
  notify();
}

export function useThreadsChosenOn(): boolean {
  return useSyncExternalStore(subscribe, threadsChosenOn, () => false);
}

/** Whether a bot opens to the thread last used, with its other threads a click away, rather than to its main thread. */
export function useShowThreads(): boolean {
  return useAdvancedMode();
}

/** Whether Advanced's sidebar lists each bot's threads under its row. */
export function useThreadLists(): boolean {
  const chosen = useThreadsChosenOn();
  return useAdvancedMode() && chosen;
}
