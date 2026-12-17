import { renderNotification, type NotificationKind, type Overrides } from "./templates";

export interface CentreRow { id: string; kind: NotificationKind; payload: Record<string, unknown>; created_at: string; read_at: string | null; facility_name: string }
export interface CentreItem { id: string; title: string; body: string; href: string | null; at: string; read: boolean; facility: string; urgent: boolean }

/**
 * What the notification centre shows for one queued alert: the same words an email would carry (including the owner's own wording), cut down to
 * a title, a short body and a link inside AssetTap. Safety alerts are marked urgent. Pure: no network, no database.
 */
export function toCentreItem(row: CentreRow, appUrl: string, overrides: Overrides = {}): CentreItem {
  const msg = renderNotification({ id: row.id, kind: row.kind, recipient_email: "", payload: row.payload, attempts: 0 }, appUrl, overrides);
  const lines = msg.text.split("\n").map((l) => l.trim()).filter(Boolean);
  const escaped = appUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`${escaped}(/[^\\s]*)?`).exec(msg.text);
  const path = found ? found[1] || "/manage" : null;
  const body = lines.filter((l) => !l.includes(appUrl) && !/^you get this because/i.test(l)).slice(0, 3).join(" ");
  const urgent = row.kind === "fault" && row.payload.severity === "safety";
  return { id: row.id, title: msg.subject, body, href: path && path.startsWith("/manage") ? path : null, at: row.created_at, read: row.read_at !== null, facility: row.facility_name, urgent };
}
