"use client";

import { useRef, useState } from "react";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { VIEW_COVER } from "@/lib/events/coverPhoto";
import type { ShownCover } from "@/lib/events/coverPhotoReads";
import { cn } from "@/lib/utils";

/** The cover photo on the event's page, whole. The button lies over the photo and not around it, which would hide its description. */
export function CoverPhoto({ cover, title, className }: { cover: ShownCover; title: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className={cn("relative overflow-hidden rounded-2xl", className)}>
      {/* The size only holds the photo's place until it loads; it then shows in its own proportions. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed link to a private file */}
      <img
        src={cover.src}
        alt={cover.description ?? ""}
        width={cover.shape === "wide" ? 1200 : 857}
        height={cover.shape === "wide" ? 675 : 1200}
        className="block h-auto w-full"
      />
      <button
        ref={trigger}
        type="button"
        aria-label={VIEW_COVER}
        onClick={() => setOpen(true)}
        className="absolute inset-0 cursor-zoom-in rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
      />
      <PhotoViewer
        images={[{ src: cover.src, alt: cover.description ?? "", title: cover.description ?? title }]}
        open={open}
        onOpenChange={setOpen}
        finalFocus={trigger}
      />
    </div>
  );
}
