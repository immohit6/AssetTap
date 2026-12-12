import { StaffScreen } from "@/components/StaffScreen";
import { LoadingRegion, Skeleton } from "@/components/ui";

export function StaffLoading({ label }: { label: string }) {
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md space-y-4 px-4 py-7">
        <LoadingRegion label={label}>
          <Skeleton className="mb-5 h-16 w-4/5" />
          <Skeleton className="h-56" />
        </LoadingRegion>
      </div>
    </StaffScreen>
  );
}
