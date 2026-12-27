import type { ShownCover } from "@/lib/events/coverPhotoReads";
import { cn } from "@/lib/utils";

/**
 * The small cover photo on an event's row: Wide as a square from its middle,
 * Card whole in its own shape. Its height is fixed and below the row's own, so
 * a row is as tall with a photo as without one.
 */
export function CoverThumb({ cover, className }: { cover: ShownCover; className: "h-12" | "h-16" }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a signed link to a private file
    <img
      src={cover.src}
      alt={cover.description ?? ""}
      loading="lazy"
      className={cn(
        "shrink-0 rounded-lg object-center",
        cover.shape === "wide" ? "aspect-square object-cover" : "aspect-[5/7] object-contain",
        className,
      )}
    />
  );
}
