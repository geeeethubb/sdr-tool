import type { Metadata } from "next";
import { Suspense } from "react";
import { FacilityDetail } from "@/components/facility/FacilityDetail";

export const metadata: Metadata = { title: "Facility · SDR Workbench" };

export default async function FacilityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // FacilityDetail reads ?from= (which search or brief the rep came from) with useSearchParams.
  return (
    <Suspense fallback={null}>
      <FacilityDetail id={id} />
    </Suspense>
  );
}
