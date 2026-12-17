import type { Block, Inline } from "@/lib/legal-blocks";

function Inlines({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        let node: React.ReactNode = p.text;
        if (p.bold) node = <strong>{node}</strong>;
        if (p.italic) node = <em>{node}</em>;
        if (p.href) node = <a href={p.href} rel="noopener noreferrer" className="underline underline-offset-2">{node}</a>;
        return <span key={i}>{node}</span>;
      })}
    </>
  );
}

/** Renders parsed Terms / Privacy blocks. Only text nodes and a fixed set of elements: nothing typed by the owner can become markup. */
export function LegalBlocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.type) {
          case "h1": return <h1 key={i}><Inlines parts={b.inline} /></h1>;
          case "h2": return <h2 key={i}><Inlines parts={b.inline} /></h2>;
          case "h3": return <h3 key={i} className="mt-6 font-bold"><Inlines parts={b.inline} /></h3>;
          case "p": return <p key={i}><Inlines parts={b.inline} /></p>;
          case "quote": return <blockquote key={i} className="border-l-4 border-slate-300 pl-4 text-slate-700"><Inlines parts={b.inline} /></blockquote>;
          case "ul": return <ul key={i} className="list-disc space-y-1 pl-6">{b.items.map((it, j) => <li key={j}><Inlines parts={it} /></li>)}</ul>;
          case "ol": return <ol key={i} start={b.start} className="list-decimal space-y-1 pl-6">{b.items.map((it, j) => <li key={j}><Inlines parts={it} /></li>)}</ol>;
          case "hr": return <hr key={i} className="my-6 border-slate-300" />;
        }
      })}
    </>
  );
}
