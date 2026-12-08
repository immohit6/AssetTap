import { SITE_NAME } from "@/lib/site";

export function BrandMark({ inverse = false, className = "" }: { inverse?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 text-[1.35rem] leading-none font-extrabold tracking-[-0.055em] ${inverse ? "text-white" : "text-brand-900"} ${className}`}>
      <span aria-hidden className={`relative grid size-9 shrink-0 place-items-center rounded-[0.65rem] ${inverse ? "bg-[#d9eed2] text-brand-900" : "bg-brand-900 text-[#e6f4c9]"}`}>
        <span className="absolute top-2 left-2 size-2 rounded-tl-[3px] border-t-[1.5px] border-l-[1.5px]" />
        <span className="absolute top-2 right-2 size-2 rounded-tr-[3px] border-t-[1.5px] border-r-[1.5px]" />
        <span className="absolute bottom-2 left-2 size-2 rounded-bl-[3px] border-b-[1.5px] border-l-[1.5px]" />
        <span className="absolute right-2 bottom-2 size-2 rounded-br-[3px] border-r-[1.5px] border-b-[1.5px]" />
        <span className="size-1.5 rounded-full bg-current" />
      </span>
      {SITE_NAME}
    </span>
  );
}
