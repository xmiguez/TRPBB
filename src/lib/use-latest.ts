"use client";

import { useEffect, useRef } from "react";

/** Always-current value for timers and event handlers, updated after each commit. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}
