/** The part of a display name to greet someone with: the first word. "Alex Demo" gives "Alex"; nothing usable gives "there". */
export function firstName(displayName: string | null | undefined): string {
  const first = (displayName ?? "").trim().split(/\s+/)[0] ?? "";
  return first || "there";
}
