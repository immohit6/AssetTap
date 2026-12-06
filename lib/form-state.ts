export interface FormState {
  error?: string;
  message?: string;
  /** One-time secret to show once (PIN or enrolment link). Never persisted. */
  secret?: { label: string; value: string; /** QR code of the value (SVG we generated ourselves), e.g. a tablet enrolment link. */ qrSvg?: string };
  ok?: boolean;
}
