"use client";
import { useEffect, useRef, useState } from "react";

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "touchstart", "touchmove", "wheel", "scroll"] as const;

/**
 * Calls `onIdle` after `ms` without any pointer, key, touch or scroll activity (scrolling a long list counts
 * as activity). The timer only runs while `active` is true.
 * Returns the whole seconds left once fewer than `warnBeforeMs` remain (so the screen can warn people and let
 * them keep going by touching it), otherwise null.
 */
export function useIdleReset(ms: number, onIdle: () => void, active: boolean, warnBeforeMs = 0): number | null {
  const cb = useRef(onIdle);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => { cb.current = onIdle; }, [onIdle]);

  useEffect(() => {
    if (!active) return;
    let last = Date.now();
    const tick = () => {
      const remaining = ms - (Date.now() - last);
      if (remaining <= 0) { cb.current(); return; }
      setSecondsLeft(warnBeforeMs > 0 && remaining <= warnBeforeMs ? Math.ceil(remaining / 1000) : null);
    };
    const id = setInterval(tick, 500);
    const touch = () => { last = Date.now(); setSecondsLeft(null); };
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
    return () => {
      clearInterval(id);
      setSecondsLeft(null);
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
    };
  }, [ms, active, warnBeforeMs]);

  return active ? secondsLeft : null;
}
