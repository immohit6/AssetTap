/** Pure checks for an evidence photo. The browser re-encodes every photo as a plain JPEG (which drops location and camera details); the server checks again. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_PHOTOS = 5;
export const DHASH_RE = /^[0-9a-f]{16}$/;

export type PhotoCheck = { ok: true } | { ok: false; message: string };

const RETAKE = "That photo could not be used. Please take it again.";

/** A JPEG, within the size limit, with no embedded location, camera or editing details (EXIF / XMP). */
export function checkPhoto(bytes: Uint8Array): PhotoCheck {
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return { ok: false, message: "That photo is too large. Please take it again." };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return { ok: false, message: "Only photos can be added." };
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return { ok: false, message: RETAKE };
    const marker = bytes[i + 1]!;
    if (marker === 0xff) { i += 1; continue; }              // fill byte
    if (marker === 0xda || marker === 0xd9) break;          // start of image data: the header is over
    if (marker >= 0xd0 && marker <= 0xd8 || marker === 0x01) { i += 2; continue; }   // markers without a length
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (len < 2 || i + 2 + len > bytes.length) return { ok: false, message: RETAKE };
    if (marker === 0xe1) {
      const head = String.fromCharCode(...bytes.subarray(i + 4, Math.min(i + 4 + 29, i + 2 + len)));
      if (head.startsWith("Exif") || head.startsWith("http://ns.adobe.com/xap")) return { ok: false, message: "That photo carries location or camera details. Please take it again in the app." };
    }
    i += 2 + len;
  }
  return { ok: true };
}
