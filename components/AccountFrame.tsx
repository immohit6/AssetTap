import Image from "next/image";
import type { ReactNode } from "react";
import { TAGLINE } from "@/lib/site";
import { BrandWordmark } from "@/components/BrandWordmark";

export function AccountFrame({ title, children, privateConsole = false, showPhoto = !privateConsole }: {
  title: string;
  children: ReactNode;
  privateConsole?: boolean;
  showPhoto?: boolean;
}) {
  return (
    <div className={privateConsole ? "min-h-screen bg-[#faf8f2] text-[#19382e]" : "public-account min-h-screen"}>
      <header className={privateConsole ? "border-b border-[#dce1d7] bg-[#fffdf8]" : "account-header border-b"}>
        <div className="mx-auto flex min-h-16 max-w-6xl items-center px-5 sm:px-8">
          <BrandWordmark href={privateConsole ? undefined : "/"} className={privateConsole ? undefined : "site-wordmark"} />
        </div>
      </header>
      <main id="main" className={!showPhoto
        ? "mx-auto max-w-xl px-5 py-10 sm:px-8 sm:py-16"
        : "mx-auto grid max-w-6xl items-start gap-8 px-5 py-8 sm:px-8 sm:py-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-16"}>
        <div className="mx-auto w-full max-w-lg min-w-0">
          <h1 className="mb-6 text-[clamp(2rem,4vw,3.15rem)] leading-[1.05] font-bold tracking-[-0.045em] text-brand-900 wrap-anywhere">{title}</h1>
          {children}
        </div>
        {showPhoto && (
          <figure className="account-photo relative isolate m-0 hidden min-h-[28rem] overflow-hidden rounded-[1.8rem] bg-[#19382e] lg:block">
            <Image src="/assettap-care-station.jpg" alt="A healthcare worker scanning the QR label on a shared radio." fill sizes="(min-width: 1024px) 500px, 1px" className="object-cover object-center" />
            <figcaption className="absolute right-4 bottom-4 left-4 rounded-2xl bg-[#19382e] px-5 py-4 text-lg font-bold text-white">
              {TAGLINE}
            </figcaption>
          </figure>
        )}
      </main>
    </div>
  );
}
