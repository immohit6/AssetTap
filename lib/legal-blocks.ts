/**
 * Turns the Terms / Privacy text the owner types in the portal into plain structured blocks.
 *
 * Why not render the markdown directly: the text is typed by a person and shown to the public, so nothing in it may ever become
 * live HTML or script. This parser understands only headings, paragraphs, lists, quotes, rules, bold, italic and links. Everything
 * else stays literal text. Links are kept only if they are https:// or mailto:. The output is data; screens render it as text nodes.
 */
export type Inline = { text: string; bold?: boolean; italic?: boolean; href?: string };
export type Block =
  | { type: "h1" | "h2" | "h3" | "p" | "quote"; inline: Inline[] }
  | { type: "ul"; items: Inline[][] }
  | { type: "ol"; items: Inline[][]; start?: number }
  | { type: "hr" };

const MAX_BLOCKS = 4000;
const MAX_LINK = 500;

export function safeHref(raw: string): string | null {
  const h = raw.trim();
  if (h.length === 0 || h.length > MAX_LINK || /[\s<>"'`\\\u0000-\u001f]/.test(h)) return null;
  if (/^https:\/\/[^/@\s]+(?:[/?#].*)?$/i.test(h)) return h;
  if (/^mailto:[^\s@<>,;?]+@[^\s@<>,;?]+\.[^\s@<>,;?]{2,}$/i.test(h)) return h;
  return null;
}

const TOKEN = /\[([^\]\n]{1,300})\]\(([^)\s]{1,600})\)|\*\*([^*\n]{1,500})\*\*|\*([^*\s][^*\n]{0,500})\*|\b_([^_\s][^_\n]{0,500})_\b/g;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of src.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: src.slice(last, at) });
    if (m[1] !== undefined) {
      const href = safeHref(m[2] ?? "");
      out.push(href ? { text: m[1], href } : { text: m[1] });
    } else if (m[3] !== undefined) out.push({ text: m[3], bold: true });
    else out.push({ text: (m[4] ?? m[5]) as string, italic: true });
    last = at + m[0].length;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  return out.length ? out : [{ text: src }];
}

export function parseLegal(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let quote: string[] = [];
  let list: { type: "ul" | "ol"; items: string[]; start?: number; marker?: string } | null = null;
  const flush = () => {
    if (para.length) { blocks.push({ type: "p", inline: parseInline(para.join(" ")) }); para = []; }
    if (quote.length) { blocks.push({ type: "quote", inline: parseInline(quote.join(" ")) }); quote = []; }
    if (list) {
      // A lone numbered line that reads like a heading ("1. Who these terms apply to") is a section heading: keep the author's own number
      // and show it as a heading. Left as a one-item list it would be numbered "1." every time.
      const only = list.items.length === 1 ? list.items[0] ?? "" : "";
      if (list.type === "ol" && only && only.length <= 120 && !/[.:;,!?]$/.test(only)) {
        blocks.push({ type: "h2", inline: parseInline(`${list.start ?? 1}${list.marker ?? "."} ${only}`) });
      } else if (list.type === "ol") {
        blocks.push({ type: "ol", items: list.items.map(parseInline), ...(list.start && list.start !== 1 ? { start: list.start } : {}) });
      } else blocks.push({ type: "ul", items: list.items.map(parseInline) });
      list = null;
    }
  };
  for (const raw of lines) {
    if (blocks.length >= MAX_BLOCKS) break;
    const line = raw.trimEnd();
    if (line.trim() === "") { flush(); continue; }
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) { flush(); blocks.push({ type: `h${(h[1] ?? "#").length}` as "h1" | "h2" | "h3", inline: parseInline((h[2] ?? "").trim()) }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) { flush(); blocks.push({ type: "hr" }); continue; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) { if (para.length || list) flush(); quote.push((q[1] ?? "").trim()); continue; }
    const ul = /^\s*[-*+]\s+(.+)$/.exec(line);
    const ol = /^\s*(\d{1,3})([.)])\s+(.+)$/.exec(line);
    if (ul || ol) {
      const type = ul ? "ul" : "ol";
      if (para.length || quote.length || (list && list.type !== type)) flush();
      if (!list) list = { type, items: [] };
      if (ol && list.items.length === 0) { list.start = Number(ol[1]); list.marker = ol[2]; }
      list.items.push((ul ? (ul[1] ?? "") : (ol?.[3] ?? "")).trim());
      continue;
    }
    if (quote.length || list) flush();
    para.push(line.trim());
  }
  flush();
  return blocks;
}
