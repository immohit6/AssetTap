import { BrandWordmark } from "@/components/BrandWordmark";
import type { ReactNode } from "react";

export function StaffScreen({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="brand-masthead">
        <div className="mx-auto flex max-w-5xl px-4 sm:px-8">
          <BrandWordmark href="/" className="min-h-15!" />
        </div>
      </header>
      <main id="main" className="pb-8" tabIndex={-1}>{children}</main>
    </div>
  );
}
