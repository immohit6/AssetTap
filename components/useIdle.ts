"use client";
import { useEffect, useRef } from "react";

/** Calls `onIdle` after `ms` without pointer, key or touch activity. Re-arms on every interaction. */
export function useIdleReset(ms: number, onIdle: () => void, active: boolean) {
  const cb = useRef(onIdle);
  useEffect(() => { cb.current = onIdle; }, [onIdle]);
  useEffect(() => {
    if (!active) return;
    let timer = setTimeout(() => cb.current(), ms);
    const reset = () => { clearTimeout(timer); timer = setTimeout(() => cb.current(), ms); };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset));
    return () => { clearTimeout(timer); events.forEach((e) => window.removeEventListener(e, reset)); };
  }, [ms, active]);
}
