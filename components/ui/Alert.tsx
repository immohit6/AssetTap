import type { ReactNode } from "react";
import { isUrgent, TONE_ALERT, type Tone } from "./tones";

/** A message that explains what happened and what to do next. Danger and warning are announced immediately. */
export function Alert({ tone = "info", title, children, className = "" }: { tone?: Tone; title?: string; children?: ReactNode; className?: string }) {
  return (
    <div role={isUrgent(tone) ? "alert" : "status"} data-tone={tone} className={`rounded-lg border-l-4 p-3 ${TONE_ALERT[tone]} ${className}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={title ? "mt-1" : "font-medium"}>{children}</div>}
    </div>
  );
}
