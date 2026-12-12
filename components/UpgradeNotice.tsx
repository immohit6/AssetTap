import Link from "next/link";
import { Card } from "@/components/ui";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requestUpgradeAction } from "@/app/manage/billing/upgrade-actions";
import { currentUpgradeOptions } from "@/lib/billing/upgrade";
import { UpgradeDialog } from "@/components/UpgradeDialog";

const dollars = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);

export async function UpgradeNotice({ feature, what, canUpgrade = true, featureKey, returnTo, flash, autoPrompt = true }: {
  feature: string;
  what: string;
  canUpgrade?: boolean;
  featureKey: string;
  returnTo: string;
  flash?: Record<string, string | string[] | undefined>;
  autoPrompt?: boolean;
}) {
  const options = await currentUpgradeOptions();
  const unlock = options?.restricted ? undefined : options?.locked_features.find((item) => item.key === featureKey)?.unlocked_by;
  const result = typeof flash?.ok === "string" && flash.ok.startsWith("upgrade_") ? flash.ok : undefined;
  const error = typeof flash?.error === "string" && flash.error.startsWith("upgrade_") ? flash.error : undefined;
  const requested = options?.requested.includes(featureKey);
  const upgradeHref = unlock ? `/manage/billing/change?plan=${encodeURIComponent(unlock.plan)}` : "";
  return (
    <Card title={`${feature} is not part of your plan`}>
      <Flash ok={result} error={error} />
      <p className="text-slate-700">{what}</p>
      {unlock && requested && <p className="mt-2 text-sm text-slate-700">You asked about this this week. The people who manage your plan can see your request.</p>}
      {unlock && (
        <UpgradeDialog title={`Unlock ${feature.toLowerCase()}`} description={what} autoOpen={autoPrompt && !result && !error && !requested}>
          <div className="rounded-xl border border-brand-line bg-brand-paper p-4">
            <p className="font-semibold">Included in {unlock.name}</p>
            <dl className="mt-2 grid gap-3 text-sm min-[400px]:grid-cols-2">
              <div><dt className="text-slate-700">Monthly billing</dt><dd className="text-xl font-bold tabular-nums">{dollars(unlock.monthly_cents)}</dd></div>
              <div><dt className="text-slate-700">Annual billing</dt><dd className="text-xl font-bold tabular-nums">{dollars(unlock.annual_cents)}</dd></div>
            </dl>
            <p className="mt-2 text-sm text-slate-700">AUD per facility, excluding GST.</p>
          </div>
          {options?.can_upgrade && canUpgrade ? (
            <>
              <p className="text-sm text-slate-700">Review what you’ll pay today and when your plan renews before confirming the upgrade.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Link href={`${upgradeHref}&interval=monthly`} className="btn btn-primary text-center">Review monthly upgrade</Link>
                <Link href={`${upgradeHref}&interval=annual`} className="btn btn-secondary text-center">Review annual upgrade</Link>
              </div>
            </>
          ) : requested ? (
            <p className="text-sm text-slate-700">You asked about this this week. The people who manage your plan can see your request.</p>
          ) : (
            <form action={requestUpgradeAction} className="space-y-3">
              <input type="hidden" name="feature" value={featureKey} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <p className="text-sm text-slate-700">An administrator can review your request in Plan and billing.</p>
              <SubmitButton className="btn btn-primary w-full" pendingText="Sending…">Ask your administrator</SubmitButton>
            </form>
          )}
        </UpgradeDialog>
      )}
    </Card>
  );
}
