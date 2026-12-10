import Link from "next/link";
import { SITE_NAME } from "@/lib/site";

export function BrandWordmark({ href, className = "" }: { href?: string; className?: string }) {
  const mark = (
    <>
      <span aria-hidden="true" className="grid size-9 shrink-0 grid-cols-[repeat(2,6px)] grid-rows-[repeat(2,6px)] place-content-center gap-[3px] rounded-[11px] bg-brand-900 text-brand-100">
        <span className="rounded-[1px] bg-current" />
        <span className="rounded-[1px] bg-current" />
        <span className="rounded-[1px] bg-current" />
        <span className="rounded-[1px_1px_4px_1px] bg-current opacity-55" />
      </span>
      {SITE_NAME}
    </>
  );
  const classes = `site-wordmark text-brand-900 inline-flex min-h-11 w-fit items-center gap-2.5 rounded-lg text-[1.35rem] leading-none font-extrabold tracking-[-0.055em] ${className}`;
  return href
    ? <Link href={href} aria-label={`${SITE_NAME} home`} className={classes}>{mark}</Link>
    : <span className={classes}>{mark}</span>;
}
