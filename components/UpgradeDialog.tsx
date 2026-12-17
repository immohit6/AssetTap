"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function UpgradeDialog({ title, description, autoOpen, children }: {
  title: string;
  description: string;
  autoOpen: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (autoOpen && !modal.open) modal.showModal();
    if (!autoOpen && modal.open) modal.close();
  }, [autoOpen]);

  return (
    <>
      <button ref={trigger} type="button" className="btn btn-secondary mt-3" aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>View upgrade options</button>
      <dialog ref={dialog} data-upgrade-dialog aria-labelledby={titleId} aria-describedby={descriptionId}
        onClose={() => trigger.current?.focus()}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-brand-line bg-white text-brand-900 shadow-2xl backdrop:bg-brand-900/65 backdrop:backdrop-blur-sm">
        <header className="bg-brand-900 px-5 py-5 text-white sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="min-w-0 wrap-anywhere text-2xl font-bold tracking-tight">{title}</h2>
            <button type="button" className="min-h-11 shrink-0 rounded-lg border border-white/60 px-3 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-white!"
              onClick={() => dialog.current?.close()}>Close</button>
          </div>
          <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-brand-100">{description}</p>
        </header>
        <div className="space-y-4 p-5 sm:p-6">{children}</div>
      </dialog>
    </>
  );
}
