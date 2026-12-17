import { StaffScreen } from "@/components/StaffScreen";
import { StaffError, StaffMessage } from "@/components/StaffPresentation";
import type { Metadata } from "next";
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
      <StaffMessage title="Set up this tablet" icon="tablet">
        <p>
          Only do this on the shared tablet that will stay at the ward. The link works once; after this the tablet remembers itself until a manager switches it off.
        </p>
        {error && <div className="text-left"><StaffError message="This link has already been used or has expired. Ask a manager for a new one." /></div>}
        <form action={enrolKiosk} className="pt-2">
          <input type="hidden" name="token" value={token} />
          <SubmitButton pendingText="Setting up…" className="btn btn-primary min-h-16! w-full rounded-2xl! text-xl! font-bold!">Set up this tablet</SubmitButton>
        </form>
      </StaffMessage>
    </StaffScreen>
  );
}
