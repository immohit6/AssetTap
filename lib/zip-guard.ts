/**
 * Refuses a zip (.xlsx) whose contents would expand far beyond what a staff list needs, before anything is
 * unpacked. Reads only the zip's table of contents, so the check itself costs almost nothing. (S-14)
 * The sizes are the ones the file declares; the reader also fails on files that lie about them.
 */
export const MAX_UNZIPPED_BYTES = 20_000_000;
export const MAX_ZIP_ENTRIES = 200;

/** Only for size or entry-count limits; a damaged zip throws a plain Error so people get the "couldn't read" message. */
export class ZipTooLargeError extends Error {}

export function assertZipIsReasonable(buf: Uint8Array, maxBytes = MAX_UNZIPPED_BYTES, maxEntries = MAX_ZIP_ENTRIES): void {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a readable zip");
  const entries = dv.getUint16(eocd + 10, true);
  let pos = dv.getUint32(eocd + 16, true);
  if (entries > maxEntries) throw new ZipTooLargeError("too many entries");
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (pos + 46 > buf.length || dv.getUint32(pos, true) !== 0x02014b50) throw new Error("damaged zip directory");
    total += dv.getUint32(pos + 24, true);
    if (total > maxBytes) throw new ZipTooLargeError("expands too large");
    pos += 46 + dv.getUint16(pos + 28, true) + dv.getUint16(pos + 30, true) + dv.getUint16(pos + 32, true);
  }
}
