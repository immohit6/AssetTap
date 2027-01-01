import { formatInTimeZone } from "@/lib/time";

export type NotificationKind = "overdue_manager" | "overdue_owner" | "fault" | "maintenance_due" | "missing_auto" | "guest_access_ended" | "handover_reminder" | "handover_escalation" | "task_reminder" | "task_missed" | "task_escalation" | "asset_quarantined" | "warranty_expiry";
/** `idempotencyKey` is set by the queue worker (one per queued notification). A provider that supports idempotency keys must pass it on, so a retry after a lost report can never send the same e-mail twice. */
export interface Message {
  to: string; subject: string; text: string; idempotencyKey?: string;
  /** Set by `addressed()` in streams.ts, never by a template. A provider must send from `from`, reply to `replyTo`, and refuse a message that has no `from`. */
  stream?: "staff" | "admin" | "billing" | "promotion"; from?: { email: string; name: string }; replyTo?: string;
  /** Promotional email only: the working unsubscribe link the provider must put in the message and its List-Unsubscribe header. */
  unsubscribeUrl?: string;
  /** Promotional email only: the https address a mail program POSTs to for a one-tap unsubscribe (RFC 8058). Both links must be present. */
  unsubscribeOneClickUrl?: string;
}
export interface QueuedNotification { id: string; kind: NotificationKind; recipient_email: string; payload: Record<string, unknown>; attempts: number }

/** Plain text only. Control characters are removed from anything a person typed (asset names) so a subject can never be split or forged. */
const clean = (v: unknown, max = 120) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const when = (iso: unknown, tz: string) => { try { return formatInTimeZone(String(iso), tz); } catch { return clean(iso); } };
const hoursText = (min: number) => (min >= 120 ? `${Math.floor(min / 60)} hours` : `${Math.max(min, 0)} minutes`);

/** Wording the owner has chosen for a kind (subject and opening text, with {asset} {facility} {when} {duration}). */
export type Overrides = Partial<Record<string, { subject: string; intro: string }>>;
/** The kinds whose wording the owner can change, and the placeholders every one of them understands. */
export const EDITABLE_KINDS = ["overdue_manager", "overdue_owner", "fault", "maintenance_due", "missing_auto", "task_reminder", "task_missed", "task_escalation", "asset_quarantined", "warranty_expiry"] as const;
export const PLACEHOLDERS = ["asset", "facility", "when", "duration", "task"] as const;

/**
 * An e-mail built from the owner's wording. The facts (item, place, time, how long) come from the system and are cleaned; the single link and the
 * footer are always added here, so no template can drop them or send people somewhere else. An unknown {word} is left out rather than shown.
 */
export function renderOverride(n: QueuedNotification, appUrl: string, ov: { subject: string; intro: string }): Message {
  const p = n.payload;
  const tz = clean(p.timezone, 60) || "UTC";
  const minutes = Number(p.minutes_overdue ?? 0);
  const days = Number(p.days ?? 0);
  const values: Record<string, string> = {
    asset: clean(p.asset_name, 120) || "An item",
    facility: clean(p.facility_name, 120) || "your facility",
    when: n.kind === "warranty_expiry" ? (clean(p.expires_on, 10) || "soon") : when(n.kind === "fault" ? p.reported_at : n.kind === "asset_quarantined" ? p.placed_at : p.due_at, tz),
    duration: n.kind === "missing_auto" ? `${days} ${days === 1 ? "day" : "days"}`
      : n.kind === "warranty_expiry" ? (() => { const d = Math.max(0, Math.floor(Number(p.days_left ?? 0))); return d === 0 ? "today" : `${d} ${d === 1 ? "day" : "days"}`; })()
      : hoursText(minutes),
    task: clean(p.task_title, 80) || "A task",
  };
  const fill = (t: string) => t.replace(/\{([a-z]+)\}/g, (_m, k: string) => values[k] ?? "");
  const link = n.kind === "maintenance_due" || n.kind === "warranty_expiry" ? `${appUrl}/manage/maintenance`
    : n.kind === "task_reminder" || n.kind === "task_missed" || n.kind === "task_escalation" ? `${appUrl}/manage/tasks`
    : n.kind === "asset_quarantined" ? `${appUrl}/manage/quarantine`
    : typeof p.asset_id === "string" && /^[0-9a-f-]{36}$/.test(p.asset_id) ? `${appUrl}/manage/assets/${p.asset_id}` : `${appUrl}/manage`;
  const footer = "\n\nYou get this because you manage equipment at this facility. To stop these emails, change your alert settings under Settings in Asset Tap.";
  return { to: n.recipient_email, subject: clean(fill(ov.subject), 150), text: `${fill(ov.intro).replace(/\u0000/g, "").slice(0, 700)}\n\nSee it here: ${link}${footer}` };
}

/** The e-mail for one queued notification. No notes or PINs are ever in the payload. The one staff name is a guest's, in guest_access_ended, so the manager can act on it. */
export function renderNotification(n: QueuedNotification, appUrl: string, overrides?: Overrides): Message {
  // A possible safety concern always uses the built-in wording, so custom text can never water it down.
  const custom = (EDITABLE_KINDS as readonly string[]).includes(n.kind) && !(n.kind === "fault" && n.payload.severity === "safety") ? overrides?.[n.kind] : undefined;
  if (custom) return renderOverride(n, appUrl, custom);
  const p = n.payload;
  const tz = clean(p.timezone, 60) || "UTC";
  const asset = clean(p.asset_name, 120) || "An item";
  const facility = clean(p.facility_name, 120);
  const link = typeof p.asset_id === "string" && /^[0-9a-f-]{36}$/.test(p.asset_id) ? `${appUrl}/manage/assets/${p.asset_id}` : `${appUrl}/manage`;
  const footer = "\n\nYou get this because you manage equipment at this facility. To stop these emails, change your alert settings under Settings in Asset Tap.";
  if (n.kind === "fault" && p.severity === "safety") {
    return {
      to: n.recipient_email,
      subject: `Possible safety concern: ${asset}`,
      text: `Staff reported a possible safety concern on ${asset}${facility ? ` at ${facility}` : ""} (${when(p.reported_at, tz)}). Please check it and, if needed, put it in quarantine so nobody uses it until you approve its return.\n\nSee it here: ${link}${footer}`,
    };
  }
  if (n.kind === "fault") {
    return {
      to: n.recipient_email,
      subject: `Fault reported: ${asset}`,
      text: `A fault was reported on ${asset}${facility ? ` at ${facility}` : ""} (${when(p.reported_at, tz)}).\n\nSee it here: ${link}${footer}`,
    };
  }
  if (n.kind === "missing_auto") {
    const days = Number(p.days ?? 0);
    return {
      to: n.recipient_email,
      subject: `Marked missing: ${asset}`,
      text: `${asset}${facility ? ` at ${facility}` : ""} was due back at ${when(p.due_at, tz)} and had still not been returned ${days} ${days === 1 ? "day" : "days"} later, so Asset Tap marked it missing. Staff can no longer collect it.\n\nIf it turns up, record it as found here: ${link}${footer}`,
    };
  }
  if (n.kind === "guest_access_ended") {
    const guest = clean(p.guest_name, 80) || "A guest staff member";
    const held = Math.max(0, Math.floor(Number(p.items_held ?? 0)));
    const revoked = p.revoked === true;
    return {
      to: n.recipient_email,
      subject: `Guest access ${revoked ? "revoked" : "ended"} with equipment still out: ${guest}`,
      text: `${guest}'s access${facility ? ` at ${facility}` : ""} ${revoked ? "was revoked" : "ended"} at ${when(p.ended_at, tz)}, and they still hold ${held} ${held === 1 ? "item" : "items"}.\n\nNothing has been returned automatically. They can still return the equipment themselves, or you can return it for them. See who holds what here: ${appUrl}/manage/guests${footer}`,
    };
  }
  if (n.kind === "handover_reminder" || n.kind === "handover_escalation") {
    const out = clean(p.outgoing_shift, 40) || "The outgoing shift";
    const inc = clean(p.incoming_shift, 40) || "the incoming shift";
    const at = when(p.change_at, tz);
    if (n.kind === "handover_reminder") {
      return {
        to: n.recipient_email,
        subject: `Shift handover soon: ${out} to ${inc}`,
        text: `The handover from ${out} to ${inc}${facility ? ` at ${facility}` : ""} is at ${at}.\n\nBoth nurses confirm it on the shared tablet (Shift handover) or on the dashboard: ${appUrl}/manage/handover${footer}`,
      };
    }
    const missing = Array.isArray(p.missing_sides) ? p.missing_sides.filter((x): x is string => x === "outgoing" || x === "incoming") : [];
    const out_ = Math.max(0, Math.floor(Number(p.still_out ?? 0)));
    return {
      to: n.recipient_email,
      subject: `Shift handover not confirmed: ${out} to ${inc}`,
      text: `The handover from ${out} to ${inc}${facility ? ` at ${facility}` : ""} was due at ${at} and has not been confirmed by ${missing.length ? `the ${missing.join(" and ")} ${missing.length === 1 ? "nurse" : "nurses"}` : "both nurses"}.${out_ > 0 ? ` ${out_} ${out_ === 1 ? "item is" : "items are"} still out with the ${out} shift.` : ""}\n\nSee the handover here: ${appUrl}/manage/handover${footer}`,
    };
  }
  if (n.kind === "task_reminder" || n.kind === "task_missed" || n.kind === "task_escalation") {
    const title = clean(p.task_title, 80) || "A task";
    const at = when(p.due_at, tz);
    const minutes = Math.max(0, Math.floor(Number(p.minutes_overdue ?? 0)));
    const footer = "\n\nYou get this because you manage this facility and alerts are on for this task. To change it, open the task schedule under Tasks in Asset Tap.";
    const here = `${appUrl}/manage/tasks`;
    if (n.kind === "task_reminder") {
      return { to: n.recipient_email, subject: `Task due soon, not started: ${title}`, text: `"${title}"${facility ? ` at ${facility}` : ""} is due at ${at} and nobody has started it yet.\n\nSee it here: ${here}${footer}` };
    }
    if (n.kind === "task_missed") {
      return { to: n.recipient_email, subject: `Task missed: ${title}`, text: `"${title}"${facility ? ` at ${facility}` : ""} was due at ${at} and has not been done (${hoursText(minutes)} ago).\n\nSee it here: ${here}${footer}` };
    }
    return { to: n.recipient_email, subject: `Task still not done: ${title}`, text: `"${title}"${facility ? ` at ${facility}` : ""} was due at ${at} and is still not done after ${hoursText(minutes)}. This is the escalation to owners.\n\nSee it here: ${here}${footer}` };
  }
  if (n.kind === "asset_quarantined") {
    const sev = p.severity === "safety" ? "safety" : "major";
    return {
      to: n.recipient_email,
      subject: `${sev === "safety" ? "Safety quarantine" : "Quarantine"}: ${asset}`,
      text: `${asset}${facility ? ` at ${facility}` : ""} was put in ${sev} quarantine at ${when(p.placed_at, tz)}. It cannot be collected until a manager approves its return to service.\n\nSee it here: ${appUrl}/manage/quarantine\n\nYou get this because you manage equipment at this facility. To stop these emails, change your alert settings under Settings in Asset Tap.`,
    };
  }
  if (n.kind === "warranty_expiry") {
    const left = Math.max(0, Math.floor(Number(p.days_left ?? 0)));
    const on = clean(p.expires_on, 10);
    return {
      to: n.recipient_email,
      subject: `Warranty ending soon: ${asset}`,
      text: `The warranty for ${asset}${facility ? ` at ${facility}` : ""} ends on ${on || "a date soon"} (${left === 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`}). Nothing changes for the item: it stays available to use.\n\nSee it here: ${appUrl}/manage/maintenance${footer}`,
    };
  }
  if (n.kind === "maintenance_due") {
    const plan = clean(p.plan_title, 80) || "An inspection";
    return {
      to: n.recipient_email,
      subject: `Inspection due: ${asset}`,
      text: `"${plan}" for ${asset}${facility ? ` at ${facility}` : ""} was due at ${when(p.due_at, tz)}.\n\nRecord it here: ${appUrl}/manage/maintenance${footer}`,
    };
  }
  const minutes = Number(p.minutes_overdue ?? 0);
  const escalated = n.kind === "overdue_owner";
  return {
    to: n.recipient_email,
    subject: `${escalated ? "Still not returned" : "Overdue"}: ${asset}`,
    text: `${asset}${facility ? ` at ${facility}` : ""} was due back at ${when(p.due_at, tz)} and is now ${hoursText(minutes)} overdue.${escalated ? "\n\nIt has not been returned since the first alert, so this reminder is going to the owners." : ""}\n\nSee it here: ${link}${footer}`,
  };
}
