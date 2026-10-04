"use client";

import { useSyncExternalStore } from "react";

/** Minimal localStorage-backed store usable from React, in sync across tabs. */
export function createLocalStore<T>(key: string, fallback: T) {
  const listeners = new Set<() => void>();
  let cache: { raw: string | null; value: T } | null = null;
  // Private browsing can reject writes; keep the value for this session instead.
  let memory: { value: T } | null = null;

  const read = (): T => {
    if (memory) return memory.value;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      return fallback;
    }
    if (cache && cache.raw === raw) return cache.value;
    let value = fallback;
    if (raw) {
      try {
        value = JSON.parse(raw) as T;
      } catch {
        value = fallback;
      }
    }
    cache = { raw, value };
    return value;
  };

  const notify = () => listeners.forEach((listener) => listener());

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  };

  return {
    use: () => useSyncExternalStore(subscribe, read, () => fallback),
    get: read,
    set(value: T) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        memory = null;
      } catch {
        memory = { value };
      }
      notify();
    },
  };
}
