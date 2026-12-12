/** Wording rules for the owner's e-mail templates. Mirrors `_notification_text_error` in the database (which stays the authority); used for the no-send preview. */
export const WORDING_PLACEHOLDERS = ["asset", "facility", "when", "duration", "task"] as const;

export function wordingError(subject: string, intro: string): string | null {
  const s = subject.trim(), i = intro.trim();
  if (s.length < 3 || s.length > 120) return "The subject must be 3 to 120 characters.";
  if (i.length < 10 || i.length > 600) return "The opening text must be 10 to 600 characters.";
  if (/[\r\n\t]/.test(subject)) return "The subject must be on one line.";
  if (/(https?:|www\.|:\/\/|@)/i.test(subject + "\n" + intro)) return "Web links and e-mail addresses cannot be typed into a template. AssetTap adds the real link itself.";
  for (const m of (subject + " " + intro).matchAll(/\{([^{}]*)\}/g)) {
    if (!(WORDING_PLACEHOLDERS as readonly string[]).includes(m[1]!)) return `{${m[1]}} is not a placeholder you can use. Use {asset}, {facility}, {when}, {duration} or {task}.`;
  }
  if (/[{}]/.test((subject + " " + intro).replace(/\{(asset|facility|when|duration|task)\}/g, ""))) return "Curly brackets can only be used for the approved placeholders.";
  // eslint-disable-next-line no-control-regex
  if (/[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(intro) || /[\x01-\x1f]/.test(subject)) return "The text contains characters that are not allowed.";
  return null;
}

/** Invented facts for the preview. Never real data, never sent anywhere. */
export const SAMPLE_PAYLOADS: Record<string, Record<string, unknown>> = {
  overdue_manager: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z", minutes_overdue: 95 },
  overdue_owner: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z", minutes_overdue: 300 },
  fault: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", reported_at: "2027-03-01T05:00:00Z" },
  maintenance_due: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z", plan_title: "Monthly check" },
  missing_auto: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z", days: 3 },
  task_reminder: { task_title: "Wipe handsets", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z" },
  task_missed: { task_title: "Wipe handsets", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z", minutes_overdue: 20 },
  task_escalation: { task_title: "Wipe handsets", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-03-01T05:00:00Z", minutes_overdue: 120 },
  asset_quarantined: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", severity: "safety", placed_at: "2027-03-01T05:00:00Z" },
  warranty_expiry: { asset_name: "Phone 4", facility_name: "Rose Court", timezone: "Australia/Sydney", expires_on: "2027-03-20", days_left: 19 },
};
