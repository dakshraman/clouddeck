import { Suspense } from "react";
import { DatabaseStudioView } from "@/components/databases/database-studio-view";
import { Skeleton } from "@/components/ui/skeleton";

export default function DatabaseStudioPage() {
  return (
    <Suspense
      fallback={
        <div className="grid gap-4">
          <Skeleton className="h-10" />
          <Skeleton className="h-96" />
        </div>
      }
    >
      <DatabaseStudioView />
    </Suspense>
  );
}
