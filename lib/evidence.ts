/** Pure checks for an evidence photo. The browser re-encodes every photo as a plain JPEG (which drops location and camera details); the server checks again. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_PHOTOS = 5;
export const DHASH_RE = /^[0-9a-f]{16}$/;

export type PhotoCheck = { ok: true } | { ok: false; message: string };

const RETAKE = "That photo could not be used. Please take it again.";

export const MIN_PHOTO_SIDE = 16;
export const MAX_PHOTO_SIDE = 8000;
export const MAX_PHOTO_PIXELS = 25_000_000;

/**
 * A real, complete JPEG: right signature, within the size limit, exactly one frame header with believable dimensions (so a file that only
 * starts like a JPEG, or is a decompression bomb, is refused), an end marker, and none of the extra blocks that can carry location, camera,
 * editing or hidden text (EXIF, XMP, comments, other application data). The browser re-encodes every photo, so honest photos have none of these.
 */
export function checkPhoto(bytes: Uint8Array): PhotoCheck {
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return { ok: false, message: "That photo is too large. Please take it again." };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return { ok: false, message: "Only photos can be added." };
  let i = 2;
  let frame: { w: number; h: number } | null = null;
  let sawScan = false;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return { ok: false, message: RETAKE };
    const marker = bytes[i + 1]!;
    if (marker === 0xff) { i += 1; continue; }              // fill byte
    if (marker === 0xda) { sawScan = true; break; }         // start of image data: the header is over
    if (marker === 0xd9) break;                             // end of image before any data: not a photo
    if (marker >= 0xd0 && marker <= 0xd8 || marker === 0x01) { i += 2; continue; }   // markers without a length
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (len < 2 || i + 2 + len > bytes.length) return { ok: false, message: RETAKE };
    if (marker === 0xe1) {
      const head = String.fromCharCode(...bytes.subarray(i + 4, Math.min(i + 4 + 29, i + 2 + len)));
      if (head.startsWith("Exif") || head.startsWith("http://ns.adobe.com/xap")) return { ok: false, message: "That photo carries location or camera details. Please take it again in the app." };
      return { ok: false, message: RETAKE };
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {          // the one frame header (baseline, extended, progressive)
      if (frame || len < 8) return { ok: false, message: RETAKE };
      frame = { h: (bytes[i + 5]! << 8) | bytes[i + 6]!, w: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    } else if (!(marker === 0xe0 || marker === 0xe2 || marker === 0xdb || marker === 0xc4 || marker === 0xdd)) {
      return { ok: false, message: RETAKE };                 // comments, other application data, unsupported frame types
    }
    i += 2 + len;
  }
  if (!sawScan || !frame) return { ok: false, message: RETAKE };
  if (frame.w < MIN_PHOTO_SIDE || frame.h < MIN_PHOTO_SIDE || frame.w > MAX_PHOTO_SIDE || frame.h > MAX_PHOTO_SIDE || frame.w * frame.h > MAX_PHOTO_PIXELS) return { ok: false, message: RETAKE };
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return { ok: false, message: RETAKE };   // cut short, or something added after the end
  return { ok: true };
}
