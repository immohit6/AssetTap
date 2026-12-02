import { LoadingRegion, Skeleton } from "@/components/ui";

/** Shown immediately while a manager page loads, so a click always feels answered. */
export default function Loading() {
  return (
    <LoadingRegion>
      <Skeleton className="mb-4 h-8 w-48" />
      <Skeleton className="mb-6 h-4 w-80 max-w-full" />
      <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>
    </LoadingRegion>
  );
}
