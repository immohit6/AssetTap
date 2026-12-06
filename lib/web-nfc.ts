/**
 * Optional "tap with this phone" support using the browser's Web NFC. Only Chrome on Android offers it (not iPhones, not desktop),
 * and only over HTTPS after a tap or click. Everything here is a progressive extra: where it is missing, the screens simply don't
 * show the button, and the normal ways (typing an Employee ID, a USB reader on a tablet) keep working.
 */
interface NfcReadingEvent { serialNumber?: string }
interface NfcReader {
  scan(options?: { signal?: AbortSignal }): Promise<void>;
  write(message: { records: { recordType: string; data: string }[] }, options?: { signal?: AbortSignal }): Promise<void>;
  addEventListener(type: "reading" | "readingerror", listener: (e: NfcReadingEvent) => void): void;
}
type NfcReaderCtor = new () => NfcReader;

const ctor = (): NfcReaderCtor | undefined =>
  typeof window === "undefined" ? undefined : (window as unknown as { NDEFReader?: NfcReaderCtor }).NDEFReader;

export const supportsWebNfc = (): boolean => ctor() !== undefined;

/** Waits for one tag or card to be tapped and resolves with its serial number ("04:a1:b2:..."). Rejects on cancel, timeout or no permission. */
export function readTagSerial(signal: AbortSignal): Promise<string> {
  const C = ctor();
  if (!C) return Promise.reject(new Error("This phone can't read NFC in the browser."));
  return new Promise((resolve, reject) => {
    const reader = new C();
    signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
    reader.addEventListener("reading", (e) => (e.serialNumber ? resolve(e.serialNumber) : reject(new Error("That tag has no readable number."))));
    reader.addEventListener("readingerror", () => reject(new Error("Couldn't read that. Hold it flat against the phone and try again.")));
    reader.scan({ signal }).catch(reject);
  });
}

/** Writes a web address to a blank (or rewritable) NFC sticker as a standard link record. */
export async function writeUrlToTag(url: string, signal: AbortSignal): Promise<void> {
  const C = ctor();
  if (!C) throw new Error("This phone can't write NFC in the browser.");
  await new C().write({ records: [{ recordType: "url", data: url }] }, { signal });
}
