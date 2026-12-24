import Link from "next/link";
import { CalendarX, MapPin } from "lucide-react";
import type { HomeNotice } from "@/lib/groups/groupHome";

/** One changed date on Home; it opens the date, or the next one. */
export function NoticeCard({ notice }: { notice: HomeNotice }) {
  const Icon = notice.kind === "moved" ? MapPin : CalendarX;
  return (
    <Link
      href={notice.href}
      className="flex min-h-11 gap-3 rounded-2xl bg-brand-accent/25 p-4 transition-colors hover:bg-brand-accent/35"
    >
      <Icon className="mt-0.5 h-6 w-6 shrink-0 text-brand-accent-text" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block font-serif text-xl font-medium leading-snug tracking-tight text-foreground">
          {notice.title}
        </span>
        {notice.detail && (
          <span className="mt-0.5 block font-sans text-base text-foreground">{notice.detail}</span>
        )}
      </span>
    </Link>
  );
}
