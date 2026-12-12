"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";

type DeleteState = { error: string } | null;
type DeleteAction = (previous: DeleteState, formData: FormData) => Promise<DeleteState>;

export function DeleteCustomer({ organisationName, deleteAction, blockedReason }: {
  organisationName: string;
  deleteAction: DeleteAction;
  blockedReason?: string;
}) {
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <section aria-labelledby={headingId} className="mt-8 rounded-xl border border-red-200 bg-white p-4 sm:p-6">
      <h2 id={headingId} className="text-lg font-semibold text-brand-900">Delete customer</h2>
      <p className="mt-1 text-sm text-slate-700">
        Permanently remove this organisation and its data from Asset Tap.
      </p>
      {blockedReason ? (
        <p className="mt-3 text-sm font-medium text-red-800">{blockedReason}</p>
      ) : (
        <button ref={trigger} type="button" aria-haspopup="dialog" className="btn btn-danger mt-4"
          onClick={() => setOpen(true)}>
          Delete customer
        </button>
      )}
      {open && !blockedReason && (
        <DeleteCustomerDialog organisationName={organisationName} deleteAction={deleteAction}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }} />
      )}
    </section>
  );
}

function DeleteCustomerDialog({ organisationName, deleteAction, onClose }: {
  organisationName: string;
  deleteAction: DeleteAction;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const [confirmation, setConfirmation] = useState("");
  const [result, submit, pending] = useActionState(deleteAction, null);
  const matches = confirmation === organisationName;

  useEffect(() => {
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId} onClose={onClose}
      onCancel={(event) => { if (pending) event.preventDefault(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-brand-line bg-white p-5 text-brand-900 shadow-2xl backdrop:bg-brand-900/65 backdrop:backdrop-blur-sm sm:p-6">
      <h2 id={titleId} className="wrap-anywhere text-xl font-bold">Delete {organisationName}?</h2>
      <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-slate-700">
        This permanently removes its facilities, equipment, staff records and activity history. Sign-in accounts stay in place. This cannot be undone.
      </p>
      <form action={submit} className="mt-5 space-y-4">
        <div>
          <label htmlFor={inputId} className="label wrap-anywhere">
            Type <strong>{organisationName}</strong> to confirm
          </label>
          <input id={inputId} name="confirmationName" className="field" value={confirmation} required
            autoComplete="off" autoCapitalize="off" spellCheck={false} readOnly={pending}
            onChange={(event) => setConfirmation(event.target.value)} />
        </div>
        {result?.error && <p role="alert" className="wrap-anywhere text-sm font-medium text-red-800">{result.error}</p>}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" disabled={pending}
            onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="btn btn-danger transition-none! disabled:bg-slate-100! disabled:text-slate-600! disabled:opacity-100!"
            disabled={!matches || pending}>
            {pending ? "Deleting…" : "Permanently delete customer"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
