import type { Metadata } from "next";
import { StaffNotice, StaffPageFrame } from "@/components/StaffPageFrame";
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
    <StaffPageFrame context="Shared tablet">
      <StaffNotice title="Set up this tablet">
        <p className="mt-3 leading-relaxed text-[#435a50]">
          Use this link on the tablet that will stay on the ward. The link works once, and the tablet stays enrolled until a manager switches it off.
        </p>
        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 font-medium text-red-800">
            This link has already been used or has expired. Ask a manager for a new one.
          </p>
        )}
        <form action={enrolKiosk} className="mt-6">
          <input type="hidden" name="token" value={token} />
          <SubmitButton className="btn btn-primary w-full rounded-full!" pendingText="Setting up…">Set up this tablet</SubmitButton>
        </form>
      </StaffNotice>
    </StaffPageFrame>
  );
}
