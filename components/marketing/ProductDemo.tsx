"use client";

import { useState } from "react";

const initial = [
  { id: "PH-01", name: "Staff phone 01", state: "Available", holder: "Charging station" },
  { id: "PH-02", name: "Staff phone 02", state: "In use", holder: "Alex · 7:00 am" },
  { id: "RD-01", name: "Radio 01", state: "Overdue", holder: "Sam · 6:45 am" },
  { id: "KY-01", name: "Shared keys", state: "Available", holder: "Key station" },
  { id: "TB-01", name: "Shared tablet", state: "Faulty", holder: "Screen damaged" },
];
const tone: Record<string,string> = { Available: "bg-[#e3f0e6] text-[#23593e]", "In use": "bg-[#e8edf4] text-[#354c72]", Overdue: "bg-[#f9e8df] text-[#9c4029]", Faulty: "bg-[#f6efd9] text-[#785b18]" };

export default function ProductDemo() {
  const [rows, setRows] = useState(initial);
  const [mode, setMode] = useState<"board" | "staff">("board");
  const [selected, setSelected] = useState("PH-01");
  const [notice, setNotice] = useState("");
  const asset = rows.find(r => r.id === selected) ?? rows[0];
  const own = asset.holder === "Demo employee";
  function transact() {
    if (!own && asset.state !== "Available") return;
    setRows(old => old.map(r => r.id === asset.id ? { ...r, state: own ? "Available" : "In use", holder: own ? initial.find(i => i.id === r.id)?.holder ?? "Storage" : "Demo employee" } : r));
    setNotice(asset.name + (own ? " returned." : " collected."));
  }
  return <div className="overflow-hidden rounded-[24px] border border-[#d8e3d9] bg-white shadow-[0_24px_70px_-30px_#123f3750]">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5ebe4] px-5 py-4">
      <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-[#438367]" aria-hidden="true"/><span className="text-xs font-semibold uppercase tracking-[0.12em] text-[#456354]">Interactive demo</span></div>
      <div role="group" aria-label="Demo view" className="flex rounded-lg bg-[#edf2eb] p-1">
        <button type="button" aria-pressed={mode === "board"} onClick={() => {setMode("board");setNotice("");}} className={"rounded-md px-3 py-2 text-xs font-semibold " + (mode === "board" ? "bg-white text-[#123f37] shadow-sm" : "text-[#54685b]")}>Manager</button>
        <button type="button" aria-pressed={mode === "staff"} onClick={() => {setMode("staff");setNotice("");}} className={"rounded-md px-3 py-2 text-xs font-semibold " + (mode === "staff" ? "bg-white text-[#123f37] shadow-sm" : "text-[#54685b]")}>Staff scan</button>
      </div>
    </div>
    {mode === "board" ? <div className="p-5 sm:p-7">
      <p className="text-xs font-medium text-[#62766b]">Wattle House · Fictional facility</p>
      <h3 className="mt-1 text-2xl font-bold tracking-tight text-[#123f37]">Equipment overview</h3>
      <div className="my-6 grid grid-cols-3 gap-2 sm:gap-3">
        {[["Available", rows.filter(r=>r.state==="Available").length], ["Checked out", rows.filter(r=>r.state==="In use" || r.state==="Overdue").length], ["Overdue", rows.filter(r=>r.state==="Overdue").length]].map(([label,n]) => <div key={label} className="rounded-xl border border-[#e5ebe4] bg-[#f7f9f5] p-3"><p className="text-[11px] font-medium text-[#54685b] sm:text-xs">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums text-[#123f37] sm:text-3xl">{n}</p></div>)}
      </div>
      <div className="space-y-0" aria-label="Demo equipment register">{rows.map(r => <div key={r.id} className="flex items-center justify-between gap-3 border-t border-[#e5ebe4] py-3">
        <div className="min-w-0"><p className="text-sm font-semibold text-[#203d31]">{r.name}</p><p className="text-xs text-[#62766b]">{r.holder}</p></div><span className={"shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold " + tone[r.state]}>{r.state}</span>
      </div>)}</div>
      <p className="mt-4 text-xs text-[#62766b]">Try the Staff scan tab, then return here to see the register change.</p>
    </div> : <div className="p-5 sm:p-7">
      <p className="text-xs font-semibold uppercase tracking-wider text-[#62766b]">Simulated QR scan</p>
      <label htmlFor="demo-asset" className="mt-4 block text-sm font-semibold text-[#123f37]">Choose equipment</label>
      <select id="demo-asset" value={selected} onChange={e=>{setSelected(e.target.value);setNotice("");}} className="mt-2 min-h-12 w-full rounded-lg border border-[#bdcdc5] bg-white px-3 text-sm text-[#123f37]">{rows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
      <div className="my-5 rounded-2xl bg-[#f1f5ef] p-5 text-center"><p className="text-xs text-[#62766b]">{asset.id}</p><p className="mt-1 text-xl font-bold text-[#123f37]">{asset.name}</p><p className="mt-2 text-sm text-[#40584d]">{own ? "You hold this item" : asset.state}</p><p className="mt-4 text-xs text-[#62766b]">Demo employee · identity simulated</p></div>
      <button type="button" onClick={transact} disabled={!own && asset.state!=="Available"} className="min-h-12 w-full rounded-xl bg-[#123f37] px-4 py-3 text-sm font-semibold text-white hover:bg-[#20594a] disabled:cursor-not-allowed disabled:bg-[#637a6b]">{own ? "Return equipment" : asset.state==="Available" ? "Collect equipment" : "Equipment unavailable"}</button>
      <p aria-live="polite" className="mt-3 min-h-5 text-sm font-medium text-[#23593e]">{notice}</p>
    </div>}
    <div className="flex items-center justify-between gap-3 border-t border-[#e5ebe4] px-5 py-3 text-xs text-[#62766b]"><span>Sample data only · no real transactions</span><button type="button" onClick={()=>{setRows(initial);setNotice("");setSelected("PH-01");setMode("board");}} className="min-h-10 font-semibold text-[#123f37] underline">Reset</button></div>
  </div>;
}
