import { BrandWordmark } from "@/components/BrandWordmark";
import type { ReactNode } from "react";

/** Shell for every staff screen (QR page, kiosk, tasks, inspections). The `staff-app` class scopes the large-touch theme to these screens only. */
export function StaffScreen({ children }: { children: ReactNode }) {
  return (
    <div className="staff-app">
      <header className="brand-masthead">
        <div className="mx-auto flex max-w-5xl px-4 sm:px-8">
          <BrandWordmark href="/" className="min-h-15!" />
        </div>
      </header>
      <main id="main" className="pb-10" tabIndex={-1}>{children}</main>
    </div>
  );
}
