"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

/** Reads the page again, as the end of a line that says what couldn't be loaded. */
export function RetryLink() {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  return (
    <button
      type="button"
      disabled={retrying}
      onClick={() => startRetry(() => router.refresh())}
      className="inline-flex min-h-12 items-center rounded-sm font-semibold text-brand-primary-text underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
    >
      Try again.
    </button>
  );
}
