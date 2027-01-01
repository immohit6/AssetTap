import { LoadingRegion, Skeleton } from "@/components/ui";

export default function Loading() {
  return (
    <LoadingRegion label="Loading this console page…">
      <Skeleton className="mb-5 h-24" />
      <Skeleton className="mb-3 h-16" />
      <Skeleton className="h-16" />
    </LoadingRegion>
  );
}
