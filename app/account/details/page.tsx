import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DetailsForm } from "@/components/DetailsForm";
import { getAccount, firstName } from "@/lib/account";

export const metadata: Metadata = { title: "Your organisation details" };

/** Shown once, straight after the first payment is confirmed. The dashboard stays closed until this is saved. */
export default async function DetailsPage() {
  const { user, state } = await getAccount();
  if (!user) redirect("/login");
  if (state?.platform_staff_listed) redirect("/platform");
  if (!state?.has_org) redirect("/onboarding");
  if (!state.operational) redirect("/account/payment");
  if (!state.details_pending) redirect("/manage");
  if (state.role !== "owner") {   // only the account owner can complete this; never bounce a member back to the dashboard (it would come straight here again)
    return (
      <AccountFrame title="Waiting for the account owner">
        <p className="text-center text-slate-700">The account owner needs to finish setting up the organisation details first. Please ask them to log in.</p>
      </AccountFrame>
    );
  }
  const name = firstName(user.user_metadata);
  return (
    <AccountFrame title={name ? `Payment received. Thanks, ${name}` : "Payment received. Thank you"}>
      <p className="mb-6 text-center text-slate-700">One last step: tell us your organisation and first facility, then your dashboard opens.</p>
      <DetailsForm />
    </AccountFrame>
  );
}
