"use client";
import { useState } from "react";
import Link from "next/link";
import { plans, type BillingInterval } from "./plans";
import { primary, secondary } from "./Chrome";
const aud = (n:number) => new Intl.NumberFormat("en-AU",{style:"currency",currency:"AUD",minimumFractionDigits:2}).format(n);

export default function PricingCards() {
  const [interval, setInterval] = useState<BillingInterval>("monthly");
  return <>
    <div className="mx-auto mt-8 flex w-fit flex-wrap justify-center gap-1 rounded-xl bg-[#e6eee2] p-1" role="group" aria-label="Billing interval">
      {(["monthly","annual"] as const).map(i=><button key={i} type="button" aria-pressed={interval===i} onClick={()=>setInterval(i)} className={"min-h-11 rounded-lg px-4 text-sm font-semibold " + (interval===i ? "bg-white text-[#123f37] shadow-sm" : "text-[#52685b]")}>{i==="monthly"?"Monthly":"Annual · proposed 20% saving"}</button>)}
    </div>
    <div className="mt-10 grid gap-5 lg:grid-cols-3">{plans.map(p=><article key={p.id} className={"flex flex-col rounded-[24px] border bg-white p-7 " + (p.id==="professional"?"border-[#56816a] shadow-lg shadow-[#123f37]/5":"border-[#dce5dc]")}>
      <p className="text-xs font-semibold uppercase tracking-wider text-[#56816a]">{p.id==="professional"?"Growth plan":"Proposed plan"}</p><h2 className="mt-4 text-2xl font-bold tracking-tight">{p.name}</h2><p className="mt-2 min-h-12 text-sm leading-relaxed text-[#52685b]">{p.summary}</p>
      <p className="mt-6 text-4xl font-semibold tracking-tight tabular-nums">{aud(interval==="monthly"?p.monthlyAud:p.annualAud/12)}<span className="ml-1 text-sm font-normal tracking-normal text-[#52685b]"> / month</span></p>
      <p className="mt-2 text-xs text-[#52685b]">{interval==="annual"?aud(p.annualAud)+" billed annually (proposed)":"AUD, billed monthly (proposed)"}</p>
      <ul className="my-7 flex-1 space-y-3 border-t border-[#e5ebe4] pt-6 text-sm text-[#40584d]"><li><span aria-hidden="true" className="mr-2 text-[#56816a]">✓</span>Up to {p.assets} assets</li>{p.features.map(f=><li key={f}><span aria-hidden="true" className="mr-2 text-[#56816a]">✓</span>{f}</li>)}</ul>
      <Link href="/signup" className={p.id==="professional"?primary:secondary}>Explore pilot account</Link>
    </article>)}</div>
    <p className="mt-5 text-center text-sm text-[#52685b]">Indicative pricing only. Plans, limits and GST treatment are not final. No payment or subscription is created by this page.</p>
  </>;
}
