"use client";
import { useEffect, useRef, useState } from "react";
import { writeUrlToTag } from "@/lib/web-nfc";
import { useWebNfc } from "@/components/useWebNfc";

/** Lets a manager on an Android phone write each item's collect/return link onto a blank NFC sticker. Shows nothing where the browser can't. */
export function NfcWriter({ items }: { items: { id: string; name: string; url: string }[] }) {
  const ok = useWebNfc();
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  if (!ok || items.length === 0) return null;

  async function write(item: { id: string; name: string; url: string }) {
    abort.current?.abort();
    const ctl = new AbortController(); abort.current = ctl;
    const timer = setTimeout(() => ctl.abort(), 20_000);
    setNote({ id: item.id, text: "Hold a blank NFC sticker against the back of the phone…" });
    try { await writeUrlToTag(item.url, ctl.signal); setNote({ id: item.id, text: "Written. Tap the sticker to test it, then stick it on." }); }
    catch (e) { setNote({ id: item.id, text: ctl.signal.aborted ? "Nothing was tapped. Try again." : (e instanceof Error ? e.message : "Couldn't write that sticker.") }); }
    finally { clearTimeout(timer); }
  }

  return (
    <section aria-labelledby="nfc-write" className="card max-w-2xl">
      <h2 id="nfc-write" className="font-semibold">Write NFC stickers from this phone</h2>
      <p className="mt-1 text-sm text-slate-700">One sticker per item. Each one holds that item&apos;s collect/return link, the same one its QR label opens. Staff still sign in with their own details.</p>
      <ul className="mt-2 space-y-2">
        {items.slice(0, 50).map((it) => (
          <li key={it.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{it.name}</span>
            <button type="button" className="btn btn-secondary min-h-10" onClick={() => write(it)} aria-label={`Write NFC sticker for ${it.name}`}>Write sticker</button>
            {note?.id === it.id && <p role="status" className="w-full text-sm text-slate-700">{note.text}</p>}
          </li>
        ))}
      </ul>
      {items.length > 50 && <p className="mt-2 text-sm text-slate-600">Showing the first 50. Print fewer labels at a time to write the rest.</p>}
    </section>
  );
}
