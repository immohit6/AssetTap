/**
 * One definition of the five message tones used everywhere (alerts, badges, banners). Class names are written out
 * in full so Tailwind can see them. Every pair has been checked for WCAG AA text contrast (see e2e/design-system.spec.ts).
 */
export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export const TONE_ALERT: Record<Tone, string> = {
  neutral: "border-slate-300 bg-slate-50 text-slate-900",
  info: "border-sky-600 bg-sky-50 text-sky-900",
  success: "border-emerald-600 bg-emerald-50 text-emerald-900",
  warning: "border-amber-600 bg-amber-50 text-amber-900",
  danger: "border-red-700 bg-red-50 text-red-900",
};

export const TONE_BADGE: Record<Tone, string> = {
  neutral: "bg-slate-200 text-slate-800 ring-slate-500",
  info: "bg-sky-100 text-sky-900 ring-sky-600",
  success: "bg-emerald-100 text-emerald-900 ring-emerald-600",
  warning: "bg-amber-100 text-amber-900 ring-amber-600",
  danger: "bg-red-100 text-red-900 ring-red-600",
};

/** Urgent tones interrupt screen readers; the others are announced politely. */
export const isUrgent = (tone: Tone) => tone === "danger" || tone === "warning";
