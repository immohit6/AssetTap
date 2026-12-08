import Link from "next/link";
import type { ReactNode } from "react";
import { SITE_NAME } from "@/lib/site";

export function StaffScreen({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#faf8f2] text-[#19382e]">
      <header className="border-b border-[#d8e1d8] bg-[#fffdf8]">
        <div className="mx-auto flex max-w-5xl px-4 sm:px-8">
          <Link href="/" className="inline-flex min-h-15 items-center gap-3 px-1 text-lg font-bold tracking-tight" aria-label={`${SITE_NAME} home`}>
            <span aria-hidden="true" className="grid size-[34px] grid-cols-[repeat(2,6px)] grid-rows-[repeat(2,6px)] place-content-center gap-[3px] rounded-[10px] bg-[#19382e] text-[#eff1d8]">
              <i className="rounded-[1px] bg-current" />
              <i className="rounded-[1px] bg-current" />
              <i className="rounded-[1px] bg-current" />
              <i className="rounded-[1px_1px_4px_1px] bg-current opacity-55" />
            </span>
            {SITE_NAME}
          </Link>
        </div>
      </header>
      <main id="main" className="pb-8" tabIndex={-1}>{children}</main>
    </div>
  );
}
