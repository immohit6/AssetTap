export interface FormState {
  error?: string;
  message?: string;
  /** One-time secret to show once (PIN or enrolment link). Never persisted. */
  secret?: { label: string; value: string };
  ok?: boolean;
}
