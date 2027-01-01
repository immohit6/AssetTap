import { BrandWordmark } from "@/components/BrandWordmark";
import { LoadingRegion, Skeleton } from "@/components/ui";

export default function Loading() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-8">
      <BrandWordmark className="mb-5" />
      <LoadingRegion>
        <Skeleton className="mb-4 h-10 w-64 max-w-full" />
        <Skeleton className="h-52 rounded-2xl" />
      </LoadingRegion>
    </main>
  );
}
