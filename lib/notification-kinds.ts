/** The alert choices a manager can make for themselves (matches the database list in migration 20270109000100). Order is the order shown. */
export const PERSONAL_ALERT_KINDS = [
  { kind: "overdue", label: "Overdue equipment", hint: "An item is past its due time." },
  { kind: "missing", label: "Missing equipment", hint: "An item was flagged missing automatically." },
  { kind: "fault", label: "Fault reports", hint: "Someone reported a fault." },
  { kind: "handover", label: "Handover reminders", hint: "A handover is waiting or was not completed." },
  { kind: "task", label: "Recurring task reminders, missed tasks and escalations", hint: "A task is due, missed or still not done." },
  { kind: "maintenance", label: "Inspection and maintenance deadlines", hint: "An inspection or service is due." },
  { kind: "quarantine", label: "Major quarantines", hint: "An item was put in major quarantine. Safety quarantines are always sent." },
  { kind: "warranty", label: "Warranty running out", hint: "A warranty ends within 30 days. Nothing changes for the item." },
] as const;
export type PersonalAlertKind = (typeof PERSONAL_ALERT_KINDS)[number]["kind"];
