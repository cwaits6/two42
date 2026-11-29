import { siteConfig } from "@/lib/config";

/** Marks every page of a staging deployment, so it is never mistaken for the live service. */
export function StagingBanner({ staging = siteConfig.staging }: { staging?: boolean }) {
  if (!staging) return null;
  return (
    <div role="note" className="bg-brand-accent px-4 py-1 text-center text-base font-semibold text-brand-navy">
      Staging
    </div>
  );
}
