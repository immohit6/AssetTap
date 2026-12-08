import type { Metadata } from "next";
import Link from "next/link";
import { AssetFlow } from "@/components/AssetFlow";
import { StaffNotice, StaffPageFrame } from "@/components/StaffPageFrame";
import { getAssetInfo } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Collect or return", robots: { index: false, follow: false } };

export default async function AssetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await getAssetInfo(token).catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));

  if (!info.ok || !info.asset_name || !info.facility_name) {
    return (
      <StaffPageFrame context="Equipment QR">
        <StaffNotice title="Label not valid">
          <p className="mt-3 leading-relaxed text-[#435a50]">{info.message}</p>
          <Link className="btn btn-secondary mt-6 rounded-full!" href="/">AssetTap home</Link>
        </StaffNotice>
      </StaffPageFrame>
    );
  }
  // Only the asset name and facility are shown before a PIN. Never status or holder.
  return (
    <StaffPageFrame context="Equipment QR">
      <AssetFlow token={token} assetName={info.asset_name} facilityName={info.facility_name} timezone={info.timezone ?? "Australia/Melbourne"} />
    </StaffPageFrame>
  );
}
