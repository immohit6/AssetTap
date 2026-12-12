import { StaffScreen } from "@/components/StaffScreen";
import type { Metadata } from "next";
import { Alert } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { enrolKiosk } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up this tablet", robots: { index: false, follow: false } };

export default async function EnrolPage({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">Set up this tablet</h1>
        <p className="mt-3 text-slate-700">
          Only do this on the shared tablet that will stay at the ward. The link works once; after this the tablet remembers itself until a manager switches it off.
        </p>
        {error && (
          <Alert tone="danger" className="mt-4 text-left">This link has already been used or has expired. Ask a manager for a new one.</Alert>
        )}
        <form action={enrolKiosk} className="mt-6">
          <input type="hidden" name="token" value={token} />
          <SubmitButton pendingText="Setting up…">Set up this tablet</SubmitButton>
        </form>
      </div>
    </StaffScreen>
  );
}
