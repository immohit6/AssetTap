import type {
  AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON,
} from "@simplewebauthn/server";

/**
 * Browser-side helpers for staff passkeys. No dependency and no secrets: only the conversion between the server's JSON and the phone's binary
 * values (the part that is easy to get subtly wrong). Import from client components only.
 *
 * Both calls resolve to { ok: true, response } to send to the server action, or { ok: false, reason }:
 *   "cancelled"       the person dismissed the prompt or it timed out: say nothing, fall back to Employee ID and PIN.
 *   "already_added"   this phone already has a passkey for AssetTap (only when adding).
 *   "unsupported"     this browser cannot do passkeys.
 *   "failed"          anything else: show "That didn't work. Use your Employee ID and PIN instead."
 */
export type BrowserResult<T> = { ok: true; response: T } | { ok: false; reason: "cancelled" | "already_added" | "unsupported" | "failed" };

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && typeof navigator !== "undefined" && !!navigator.credentials;
}

export function base64urlToBuffer(s: string): ArrayBuffer {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function bufferToBase64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function reasonFor(e: unknown): "cancelled" | "already_added" | "failed" {
  const name = (e as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "AbortError") return "cancelled";
  if (name === "InvalidStateError") return "already_added";
  return "failed";
}

/** Ask the phone to make a passkey (fingerprint, face or screen lock). Send `response` to passkeyRegisterVerifyAction. */
export async function createPasskey(options: PublicKeyCredentialCreationOptionsJSON): Promise<BrowserResult<RegistrationResponseJSON>> {
  if (!passkeysSupported()) return { ok: false, reason: "unsupported" };
  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: base64urlToBuffer(options.challenge),
        user: { ...options.user, id: base64urlToBuffer(options.user.id) },
        excludeCredentials: (options.excludeCredentials ?? []).map((c) => ({ ...c, id: base64urlToBuffer(c.id) })) as PublicKeyCredentialDescriptor[],
      } as PublicKeyCredentialCreationOptions,
    })) as PublicKeyCredential | null;
    if (!cred) return { ok: false, reason: "cancelled" };
    const r = cred.response as AuthenticatorAttestationResponse;
    return {
      ok: true,
      response: {
        id: cred.id,
        rawId: bufferToBase64url(cred.rawId),
        type: "public-key",
        ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment as "platform" | "cross-platform" } : {}),
        clientExtensionResults: cred.getClientExtensionResults() as RegistrationResponseJSON["clientExtensionResults"],
        response: {
          clientDataJSON: bufferToBase64url(r.clientDataJSON),
          attestationObject: bufferToBase64url(r.attestationObject),
          transports: (r.getTransports?.() ?? []) as RegistrationResponseJSON["response"]["transports"],
        },
      },
    };
  } catch (e) {
    return { ok: false, reason: reasonFor(e) };
  }
}

/** Ask the phone to sign in with a passkey it holds for this site. Send `response` to passkeySignInVerifyAction. */
export async function getPasskey(options: PublicKeyCredentialRequestOptionsJSON): Promise<BrowserResult<AuthenticationResponseJSON>> {
  if (!passkeysSupported()) return { ok: false, reason: "unsupported" };
  try {
    const cred = (await navigator.credentials.get({
      publicKey: {
        ...options,
        challenge: base64urlToBuffer(options.challenge),
        allowCredentials: (options.allowCredentials ?? []).map((c) => ({ ...c, id: base64urlToBuffer(c.id) })) as PublicKeyCredentialDescriptor[],
      } as PublicKeyCredentialRequestOptions,
    })) as PublicKeyCredential | null;
    if (!cred) return { ok: false, reason: "cancelled" };
    const r = cred.response as AuthenticatorAssertionResponse;
    return {
      ok: true,
      response: {
        id: cred.id,
        rawId: bufferToBase64url(cred.rawId),
        type: "public-key",
        ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment as "platform" | "cross-platform" } : {}),
        clientExtensionResults: cred.getClientExtensionResults() as AuthenticationResponseJSON["clientExtensionResults"],
        response: {
          clientDataJSON: bufferToBase64url(r.clientDataJSON),
          authenticatorData: bufferToBase64url(r.authenticatorData),
          signature: bufferToBase64url(r.signature),
          ...(r.userHandle ? { userHandle: bufferToBase64url(r.userHandle) } : {}),
        },
      },
    };
  } catch (e) {
    return { ok: false, reason: reasonFor(e) };
  }
}
