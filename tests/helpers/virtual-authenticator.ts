import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/**
 * A stand-in for a phone: a real P-256 key pair, real signatures, and the same bytes a browser would send back (WebAuthn level 2,
 * "none" attestation, ES256). Lets tests run the genuine verification library end to end without a browser or a device.
 * Every knob below exists so a test can behave like an honest phone or like an attacker.
 */

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();
const b64u = (b: Buffer) => b.toString("base64url");

const cborBytes = (b: Buffer) =>
  b.length < 24 ? Buffer.concat([Buffer.from([0x40 + b.length]), b])
    : b.length < 256 ? Buffer.concat([Buffer.from([0x58, b.length]), b])
      : Buffer.concat([Buffer.from([0x59, b.length >> 8, b.length & 255]), b]);
const cborText = (s: string) => Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)]);

export interface CreateOptions {
  /** Which site the phone believes it is talking to (default: the options' rp id). An attacker's page would use its own. */
  rpId?: string;
  origin: string;
  /** User verified (fingerprint / face / screen lock). Default true. */
  userVerified?: boolean;
  /** Replace the challenge the phone signs over. */
  challenge?: string;
  /** Mark the credential as syncing between devices (a passkey in a password manager or iCloud Keychain). */
  multiDevice?: boolean;
}
export interface GetOptions {
  rpId?: string;
  origin: string;
  userVerified?: boolean;
  /** Counter to report. Default: previous + 1. */
  counter?: number;
  challenge?: string;
  /** What the phone says the user handle is. Default: the real one; `null` leaves it out. */
  userHandle?: string | null;
  /** Corrupt the signature. */
  tamper?: boolean;
}

export class VirtualAuthenticator {
  readonly credentialId = randomBytes(32);
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  private counter = 0;
  userHandle: string | null = null;

  constructor() {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = pair.privateKey;
    this.publicKey = pair.publicKey;
  }

  get id(): string { return b64u(this.credentialId); }

  /** The COSE_Key (ES256) a real phone would hand back. */
  private coseKey(): Buffer {
    const jwk = this.publicKey.export({ format: "jwk" }) as { x: string; y: string };
    return Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), Buffer.from(jwk.x, "base64url"), Buffer.from([0x22, 0x58, 0x20]), Buffer.from(jwk.y, "base64url")]);
  }

  /** What the browser returns from navigator.credentials.create(). */
  create(options: { challenge: string; rp: { id?: string }; user: { id: string } }, o: CreateOptions) {
    const rpId = o.rpId ?? options.rp.id ?? "";
    this.userHandle = options.user.id;
    const flags = 0x01 | ((o.userVerified ?? true) ? 0x04 : 0) | 0x40 | (o.multiDevice ? 0x08 | 0x10 : 0);
    const counter = Buffer.alloc(4);
    const credLen = Buffer.alloc(2);
    credLen.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([sha256(rpId), Buffer.from([flags]), counter, Buffer.alloc(16), credLen, this.credentialId, this.coseKey()]);
    const attestationObject = Buffer.concat([Buffer.from([0xa3]), cborText("fmt"), cborText("none"), cborText("attStmt"), Buffer.from([0xa0]), cborText("authData"), cborBytes(authData)]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge ?? options.challenge, origin: o.origin, crossOrigin: false }));
    return {
      id: this.id, rawId: this.id, type: "public-key" as const, authenticatorAttachment: "platform" as const, clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ["internal"] },
    };
  }

  /** What the browser returns from navigator.credentials.get(). */
  get(options: { challenge: string; rpId?: string }, o: GetOptions) {
    const rpId = o.rpId ?? options.rpId ?? "";
    this.counter = o.counter ?? this.counter + 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const authData = Buffer.concat([sha256(rpId), Buffer.from([0x01 | ((o.userVerified ?? true) ? 0x04 : 0)]), counter]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: o.challenge ?? options.challenge, origin: o.origin, crossOrigin: false }));
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.privateKey);
    if (o.tamper) signature[signature.length - 1] = signature[signature.length - 1]! ^ 0xff;
    const handle = o.userHandle === undefined ? this.userHandle : o.userHandle;
    return {
      id: this.id, rawId: this.id, type: "public-key" as const, authenticatorAttachment: "platform" as const, clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature),
        ...(handle === null ? {} : { userHandle: handle }),
      },
    };
  }
}
