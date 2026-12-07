import Link from "next/link";
import { Card } from "@/components/ui";

/** Shown in place of a screen or form whose feature is not on the facility's plan. Plain words, one clear next step. */
export function UpgradeNotice({ feature, what, canUpgrade = true }: { feature: string; what: string; canUpgrade?: boolean }) {
  return (
    <Card title={`${feature} is not part of your plan`}>
      <p className="text-slate-700">{what} To use it, move to a plan that includes {feature.toLowerCase()}. Everything else keeps working as before, and returning equipment is never affected.</p>
      <p className="mt-3">
        {canUpgrade
          ? <Link href="/manage/billing/change" className="btn btn-primary">See plans and upgrade</Link>
          : <span className="text-slate-700">Ask an owner or administrator of your organisation to upgrade the plan.</span>}
      </p>
    </Card>
  );
}
