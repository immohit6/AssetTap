import { configuredSender } from "./sender";

export type Channel = "in_app" | "email" | "sms";
export interface SmsMessage { to: string; text: string }
/** Anything that can deliver one text message. No SMS provider is connected; a real one would plug in at `configuredSmsSender` only. */
export interface SmsSender { send(message: SmsMessage): Promise<void> }

/** The SMS provider in use, or null. None is connected, and nothing in AssetTap sends SMS today. */
export function configuredSmsSender(): SmsSender | null { return null; }

export interface ChannelStatus { channel: Channel; label: string; enabled: boolean; note: string }

/**
 * Honest status of each way a notification can reach a person. Safety-related alerts are never SMS-only: SMS (when one day connected)
 * would be an extra, not a replacement, and AssetTap is not an emergency notification system.
 */
export function channelStatus(): ChannelStatus[] {
  return [
    { channel: "in_app", label: "In-app notification centre", enabled: true, note: "On. Shows each person's own alerts inside AssetTap." },
    { channel: "email", label: "Email", enabled: configuredSender() !== null, note: configuredSender() ? "On." : "Off: no email provider is connected. Alerts are queued and shown in the notification centre." },
    { channel: "sms", label: "SMS", enabled: configuredSmsSender() !== null, note: configuredSmsSender() ? "On." : "Off: no SMS provider is connected and none is planned until you approve one." },
  ];
}
