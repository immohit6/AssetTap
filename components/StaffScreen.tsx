import { BrandWordmark } from "@/components/BrandWordmark";
import type { ReactNode } from "react";

export function StaffScreen({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#faf8f2] text-[#19382e]">
      <header className="border-b border-[#d8e1d8] bg-[#fffdf8]">
        <div className="mx-auto flex max-w-5xl px-4 sm:px-8">
          <BrandWordmark href="/" className="min-h-15!" />
        </div>
      </header>
      <main id="main" className="pb-8" tabIndex={-1}>{children}</main>
    </div>
  );
}
