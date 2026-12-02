import type { ReactNode } from "react";
import { TONE_BADGE, type Tone } from "./tones";

/** Short status label. Always carries text (never colour alone). */
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span data-tone={tone} className={`inline-block rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ring-inset ${TONE_BADGE[tone]}`}>{children}</span>;
}
