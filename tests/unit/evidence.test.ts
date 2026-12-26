import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
const rpc = vi.fn();
const upload = vi.fn();
const remove = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc, storage: { from: () => ({ upload, remove, download: vi.fn() }) } }) }));

import { checkPhoto, MAX_PHOTO_BYTES } from "@/lib/evidence";
import { purgeEvidence, uploadEvidence } from "@/lib/evidence-storage";

const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const jpeg = (...segments: number[][]) => new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0x00, 0x02, 1, 2, 3, 0xff, 0xd9]);
const sof = (w = 640, h = 480, marker = 0xc0) => seg(marker, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
const plain = () => jpeg(seg(0xe0, ascii("JFIF\0")), seg(0xdb, [0, 1, 2, 3]), sof());
const TOKEN = "a".repeat(64);

describe("checking a photo", () => {
  it("accepts a plain JPEG", () => { expect(checkPhoto(plain())).toEqual({ ok: true }); });
  it("refuses empty, oversize, and non-JPEG bytes", () => {
    expect(checkPhoto(new Uint8Array(0)).ok).toBe(false);
    expect(checkPhoto(new Uint8Array(MAX_PHOTO_BYTES + 1)).ok).toBe(false);
    expect(checkPhoto(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toMatchObject({ ok: false, message: "Only photos can be added." });
    expect(checkPhoto(new Uint8Array(ascii("GIF89a....")))).toMatchObject({ ok: false });
  });
  it("refuses embedded location and camera details (EXIF) and XMP", () => {
    expect(checkPhoto(jpeg(seg(0xe1, [...ascii("Exif\0\0"), 1, 2, 3])))).toMatchObject({ ok: false, message: expect.stringContaining("location or camera") });
    expect(checkPhoto(jpeg(seg(0xe0, ascii("JFIF\0")), seg(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x/>"))))).toMatchObject({ ok: false });
  });
  it("requires a real frame header with believable dimensions, so a file that only starts like a JPEG is refused (audit finding 13)", () => {
    expect(checkPhoto(jpeg(seg(0xe0, ascii("JFIF\0")), seg(0xdb, [0, 1, 2, 3])))).toMatchObject({ ok: false });   // no frame header at all
    expect(checkPhoto(jpeg(seg(0xe0, ascii("JFIF\0")), sof(8, 8)))).toMatchObject({ ok: false });                    // too small to be a photo
    expect(checkPhoto(jpeg(sof(65535, 65535)))).toMatchObject({ ok: false });                                          // decompression bomb
    expect(checkPhoto(jpeg(sof(8000, 4000)))).toMatchObject({ ok: false });                                            // 32 megapixels: over the limit
    expect(checkPhoto(jpeg(sof(640, 480), sof(640, 480)))).toMatchObject({ ok: false });                               // two frame headers
    expect(checkPhoto(jpeg(sof(4000, 3000)))).toEqual({ ok: true });
    expect(checkPhoto(jpeg(sof(640, 480, 0xc2)))).toEqual({ ok: true });                                              // progressive is fine
    expect(checkPhoto(jpeg(sof(640, 480, 0xc3)))).toMatchObject({ ok: false });                                        // lossless: not what a phone makes
  });
  it("refuses a file that is cut short, has bytes added after the end, or carries comments or other hidden blocks (audit finding 13)", () => {
    const good = plain();
    expect(checkPhoto(good.subarray(0, good.length - 2))).toMatchObject({ ok: false });
    expect(checkPhoto(new Uint8Array([...good, ...ascii("<script>alert(1)</script>")]))).toMatchObject({ ok: false });
    expect(checkPhoto(jpeg(sof(), seg(0xfe, ascii("hidden note"))))).toMatchObject({ ok: false });                    // comment
    expect(checkPhoto(jpeg(sof(), seg(0xed, ascii("Photoshop 3.0\0"))))).toMatchObject({ ok: false });                // other application data
    expect(checkPhoto(jpeg(sof(), seg(0xe1, ascii("anything else"))))).toMatchObject({ ok: false });                   // any APP1, not only EXIF/XMP
    expect(checkPhoto(jpeg(seg(0xe0, ascii("JFIF\0")), seg(0xe2, ascii("ICC_PROFILE\0")), sof()))).toEqual({ ok: true });
  });
  it("refuses a broken header and a length that runs past the end", () => {
    expect(checkPhoto(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 1, 2]))).toMatchObject({ ok: false });
    expect(checkPhoto(new Uint8Array([0xff, 0xd8, 0xff, 0x00, 1, 2, 3, 4, 5]))).toMatchObject({ ok: false });
  });
});

beforeEach(() => { rpc.mockReset(); upload.mockReset(); remove.mockReset(); });

describe("saving a photo", () => {
  it("checks, records, uploads and confirms, sending the file's SHA-256 and a valid hash only", async () => {
    rpc.mockImplementation(async (name: string) => name === "inspection_evidence_begin" ? { data: { ok: true, id: "id-1", path: "o/f/s/id-1.jpg" }, error: null } : { data: true, error: null });
    upload.mockResolvedValue({ error: null });
    const r = await uploadEvidence({ runToken: TOKEN, bytes: plain(), dhash: "0123456789abcdef" });
    expect(r).toEqual({ ok: true, id: "id-1" });
    const begin = rpc.mock.calls[0]!;
    expect(begin[0]).toBe("inspection_evidence_begin");
    expect(begin[1]).toMatchObject({ p_run_token: TOKEN, p_dhash: "0123456789abcdef", p_bytes: plain().length });
    expect(begin[1].p_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(upload).toHaveBeenCalledWith("o/f/s/id-1.jpg", expect.any(Uint8Array), { contentType: "image/jpeg", upsert: false });
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["inspection_evidence_begin", "inspection_evidence_confirm"]);
  });
  it("drops a malformed hash instead of failing", async () => {
    rpc.mockImplementation(async (name: string) => name === "inspection_evidence_begin" ? { data: { ok: true, id: "i", path: "p" }, error: null } : { data: true, error: null });
    upload.mockResolvedValue({ error: null });
    await uploadEvidence({ runToken: TOKEN, bytes: plain(), dhash: "<script>" });
    expect(rpc.mock.calls[0]![1].p_dhash).toBeNull();
  });
  it("never calls the database or storage for a bad photo", async () => {
    const r = await uploadEvidence({ runToken: TOKEN, bytes: jpeg(seg(0xe1, ascii("Exif\0\0"))), dhash: null });
    expect(r.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled(); expect(upload).not.toHaveBeenCalled();
  });
  it("passes the database's own refusal (limit, repeat, expired) back in plain words", async () => {
    rpc.mockResolvedValue({ data: { ok: false, code: "photo_limit", message: "An inspection can have up to 5 photos." }, error: null });
    expect(await uploadEvidence({ runToken: TOKEN, bytes: plain(), dhash: null })).toEqual({ ok: false, message: "An inspection can have up to 5 photos." });
    expect(upload).not.toHaveBeenCalled();
  });
  it("forgets the record when the upload fails, and never confirms it", async () => {
    rpc.mockImplementation(async (name: string) => name === "inspection_evidence_begin" ? { data: { ok: true, id: "id-2", path: "p" }, error: null } : { data: null, error: null });
    upload.mockResolvedValue({ error: { message: "boom" } });
    const r = await uploadEvidence({ runToken: TOKEN, bytes: plain(), dhash: null });
    expect(r).toMatchObject({ ok: false, message: "Something went wrong. Please try again." });
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["inspection_evidence_begin", "inspection_evidence_discard"]);
  });
  it("a database error gives a generic message, not the error text", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "secret detail" } });
    const r = await uploadEvidence({ runToken: TOKEN, bytes: plain(), dhash: null });
    expect(JSON.stringify(r)).not.toContain("secret");
  });
});

describe("clean-up", () => {
  it("deletes the files first, then marks the records", async () => {
    rpc.mockImplementation(async (name: string) => name === "evidence_purge_due" ? { data: [{ id: "a", path: "p/a.jpg" }, { id: "b", path: "p/b.jpg" }], error: null } : { data: 2, error: null });
    remove.mockResolvedValue({ error: null });
    expect(await purgeEvidence(new Date("2027-01-01T00:00:00Z"))).toEqual({ purged: 2 });
    expect(remove).toHaveBeenCalledWith(["p/a.jpg", "p/b.jpg"]);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["evidence_purge_due", "evidence_mark_purged"]);
  });
  it("marks nothing if the files could not be deleted, so the next run tries again", async () => {
    rpc.mockResolvedValue({ data: [{ id: "a", path: "p/a.jpg" }], error: null });
    remove.mockResolvedValue({ error: { message: "x" } });
    expect(await purgeEvidence(new Date())).toEqual({ purged: 0 });
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["evidence_purge_due"]);
  });
  it("does nothing when there is nothing due or the list cannot be read", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await purgeEvidence(new Date())).toEqual({ purged: 0 });
    rpc.mockRejectedValue(new Error("down"));
    expect(await purgeEvidence(new Date())).toEqual({ purged: 0 });
    expect(remove).not.toHaveBeenCalled();
  });
});
