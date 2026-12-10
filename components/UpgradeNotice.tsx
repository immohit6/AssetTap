import Link from "next/link";
import { Card } from "@/components/ui";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requestUpgradeAction } from "@/app/manage/billing/upgrade-actions";
import { currentUpgradeOptions } from "@/lib/billing/upgrade";

const dollars = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);

export async function UpgradeNotice({ feature, what, canUpgrade = true, featureKey, returnTo, flash }: {
  feature: string;
  what: string;
  canUpgrade?: boolean;
  featureKey: string;
  returnTo: string;
  flash?: Record<string, string | string[] | undefined>;
}) {
  const options = await currentUpgradeOptions();
  const unlock = options?.restricted ? undefined : options?.locked_features.find((item) => item.key === featureKey)?.unlocked_by;
  const result = typeof flash?.ok === "string" && flash.ok.startsWith("upgrade_") ? flash.ok : undefined;
  const error = typeof flash?.error === "string" && flash.error.startsWith("upgrade_") ? flash.error : undefined;
  return (
    <Card title={`${feature} is not part of your plan`}>
      <Flash ok={result} error={error} />
      <p className="text-slate-700">{what}</p>
      {unlock && (
        <>
          <p className="mt-2 text-slate-700">Included in <strong>{unlock.name}</strong> at {dollars(unlock.monthly_cents)} per facility per month or {dollars(unlock.annual_cents)} per facility per year, excluding GST.</p>
          {options?.can_upgrade && canUpgrade ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/manage/billing/change?plan=${encodeURIComponent(unlock.plan)}&interval=monthly`} className="btn btn-primary">Upgrade now</Link>
              <Link href={`/manage/billing/change?plan=${encodeURIComponent(unlock.plan)}&interval=annual`} className="btn btn-secondary">See annual price</Link>
            </div>
          ) : options?.requested.includes(featureKey) ? (
            <p className="mt-3 text-sm text-slate-700">You asked about this this week. The people who manage your plan can see your request.</p>
          ) : (
            <form action={requestUpgradeAction} className="mt-3">
              <input type="hidden" name="feature" value={featureKey} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <SubmitButton className="btn btn-secondary" pendingText="Sending…">Ask your administrator</SubmitButton>
            </form>
          )}
        </>
      )}
    </Card>
  );
}
