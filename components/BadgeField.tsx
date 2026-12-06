"use client";
import { useEffect, useRef, useState } from "react";
import { readTagSerial } from "@/lib/web-nfc";
import { useWebNfc } from "@/components/useWebNfc";

/**
 * The badge number box on the Staff page. A USB card reader types the number and presses Enter, which submits the form.
 * On an Android phone with browser NFC, "Tap with this phone" reads the badge directly. Typing the number printed on the card works anywhere.
 */
export function BadgeField({ id }: { id: string }) {
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const phone = useWebNfc();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function scan() {
    abort.current?.abort();
    const ctl = new AbortController(); abort.current = ctl;
    const timer = setTimeout(() => ctl.abort(), 20_000);
    setNote("Hold the badge against the back of the phone…");
    try { const n = await readTagSerial(ctl.signal); if (input.current) input.current.value = n; setNote("Read. Press Save badge."); }
    catch (e) { setNote(ctl.signal.aborted ? "Nothing was tapped. Try again." : (e instanceof Error ? e.message : "Couldn't read that.")); }
    finally { clearTimeout(timer); }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="label">Tap the badge on the card reader, or type the number printed on it</label>
      <input ref={input} id={id} name="badge" required maxLength={60} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="field font-mono" aria-describedby={`${id}-note`} />
      <p id={`${id}-note`} role="status" className="min-h-5 text-sm text-slate-600">{note ?? "Use the same reader the tablets use, so the numbers match."}</p>
      {phone && <button type="button" onClick={scan} className="btn btn-secondary min-h-10">Tap with this phone</button>}
    </div>
  );
}
