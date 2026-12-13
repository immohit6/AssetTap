import type { Metadata } from "next";
import { AccountFrame } from "@/components/AccountFrame";
import { SubmitButton } from "@/components/SubmitButton";
import { verifyUnsubscribeToken } from "@/lib/marketing";
import { unsubscribeAction } from "./actions";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

/**
 * Opening the link only shows a button. The change happens when the person presses it, so mail scanners that open every link
 * cannot unsubscribe people by accident. (Mail programs that support one-tap unsubscribe use /api/unsubscribe instead.)
 */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string; done?: string; busy?: string; error?: string }> }) {
  const sp = await searchParams;
  if (sp.done) {
    return (
      <AccountFrame title="You are unsubscribed" showPhoto={false}>
        <p className="text-lg text-slate-700">You will not get news or offers from Asset Tap any more. You will still get the emails your account needs, such as security and billing notices.</p>
      </AccountFrame>
    );
  }
  const valid = verifyUnsubscribeToken(sp.t) !== null;
  if (!valid) {
    return (
      <AccountFrame title="This link does not work" showPhoto={false}>
        <p className="text-lg text-slate-700">The link may be incomplete or out of date. If you have an Asset Tap account, you can turn news and offers off in Settings after you sign in. Otherwise, reply to the email and we will do it for you.</p>
      </AccountFrame>
    );
  }
  return (
    <AccountFrame title="Stop news and offers?" showPhoto={false}>
      <p className="mb-5 text-lg text-slate-700">You will stop getting news and offers from Asset Tap. Emails your account needs, such as security and billing notices, will still arrive.</p>
      {sp.busy && <p role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">Too many tries. Please wait a little and press the button again.</p>}
      {sp.error && <p role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-3 text-red-900">Something went wrong. Please press the button again.</p>}
      <form action={unsubscribeAction}>
        <input type="hidden" name="t" value={sp.t} />
        <SubmitButton pendingText="Unsubscribing…">Unsubscribe me</SubmitButton>
      </form>
    </AccountFrame>
  );
}
