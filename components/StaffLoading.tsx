import { StaffScreen } from "@/components/StaffScreen";
import { LoadingRegion, Skeleton } from "@/components/ui";

export function StaffLoading({ label }: { label: string }) {
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md space-y-4 px-4 py-7">
        <LoadingRegion label={label}>
          <div className="mb-6 flex items-center gap-4">
            <Skeleton className="size-16 shrink-0 rounded-[20px]" />
            <Skeleton className="h-14 flex-1 rounded-2xl" />
          </div>
          <Skeleton className="h-64 rounded-[28px]" />
          <Skeleton className="mt-4 h-16 rounded-2xl" />
        </LoadingRegion>
      </div>
    </StaffScreen>
  );
}
