import Link from "next/link";
import { SITE_NAME } from "@/lib/site";

export function BrandWordmark({ href, className = "" }: { href?: string; className?: string }) {
  const mark = (
    <>
      <span aria-hidden="true" className="site-wordmark-mark" />
      {SITE_NAME}
    </>
  );
  const classes = `site-wordmark text-brand-900 inline-flex min-h-11 w-fit items-center gap-2.5 rounded-lg text-[1.35rem] leading-none ${className}`;
  return href
    ? <Link href={href} aria-label={`${SITE_NAME} home`} className={classes}>{mark}</Link>
    : <span className={classes}>{mark}</span>;
}
