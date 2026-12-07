/** Browser-only: re-encode a photo as a plain JPEG (no location or camera details), at most 1600 pixels wide, under 3 MB, plus a small "look-alike" fingerprint. */
const MAX_SIDE = 1600;
const MAX_BYTES = 3 * 1024 * 1024 - 4096;

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export async function preparePhoto(file: File): Promise<{ blob: Blob; dhash: string } | null> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { return null; }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, w, h);
  let blob = await toBlob(canvas, 0.8);
  if (blob && blob.size > MAX_BYTES) blob = await toBlob(canvas, 0.6);
  if (!blob || blob.size > MAX_BYTES) return null;
  // difference hash: shrink to 9x8 grey, compare each pixel with its right-hand neighbour (64 bits, 16 hex characters)
  const small = document.createElement("canvas");
  small.width = 9; small.height = 8;
  const sctx = small.getContext("2d");
  if (!sctx) return null;
  sctx.drawImage(bitmap, 0, 0, 9, 8);
  const px = sctx.getImageData(0, 0, 9, 8).data;
  const grey = (x: number, y: number) => { const i = (y * 9 + x) * 4; return 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!; };
  let bits = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += grey(x, y) > grey(x + 1, y) ? "1" : "0";
  let dhash = "";
  for (let i = 0; i < 64; i += 4) dhash += parseInt(bits.slice(i, i + 4), 2).toString(16);
  bitmap.close?.();
  return { blob, dhash };
}
