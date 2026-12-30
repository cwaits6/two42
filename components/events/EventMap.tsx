"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { locationMap, type MapPicture } from "@/components/events/locationLookups";
import { cn } from "@/lib/utils";

/** The widest picture Google draws, in points. A wider map area scales it up. */
const MAX_WIDTH = 640;
/** The narrowest the server's map lookup accepts. */
const MIN_WIDTH = 100;
const MAP_AREA = "aspect-[4/3] w-full @lg:aspect-[2/1] @3xl:aspect-[3/1]";

type Size = { width: number; height: number };

/** The picture to ask for: the map area's own shape, so nothing is cropped or stretched. Null before it has a size. */
function pictureSize(area: Element): Size | null {
  const { width, height } = area.getBoundingClientRect();
  if (!width || !height) return null;
  const asked = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));
  return { width: asked, height: Math.round((asked * height) / width) };
}

const sameShape = (a: Size, b: Size) => Math.abs(a.width / a.height - b.width / b.height) < 0.1;

/**
 * The map for an event's location, a picture shown only once the location
 * turns out to be a real place. Anything else, such as "Room 242" or a slow or
 * failed request, renders nothing at all.
 */
export function EventMap({ location }: { location: string }) {
  // A new location starts again, so the last one's map never stands for it.
  return <LocationMap key={location} location={location} />;
}

function LocationMap({ location }: { location: string }) {
  const [measuring, setMeasuring] = useState(false);
  const [size, setSize] = useState<Size | null>(null);
  const [picture, setPicture] = useState<MapPicture | null>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLImageElement>(null);

  // Layout effects, so the probe comes and goes before the browser paints and
  // the page never shows a gap where a map might be.
  useLayoutEffect(() => setMeasuring(true), []);
  useLayoutEffect(() => {
    if (!measuring || !probeRef.current) return;
    setSize(pictureSize(probeRef.current));
    setMeasuring(false);
  }, [measuring]);

  useEffect(() => {
    if (!size) return;
    let cancelled = false;
    void locationMap(location, size).then((answer) => {
      if (!cancelled) setPicture(answer);
    });
    return () => {
      cancelled = true;
    };
  }, [location, size]);

  // The old picture stays, whole, until the one for the new shape arrives.
  const shown = picture !== null;
  useEffect(() => {
    const area = areaRef.current;
    if (!shown || !area) return;
    const observer = new ResizeObserver(() => {
      const next = pictureSize(area);
      if (next) setSize((asked) => (asked && sameShape(asked, next) ? asked : next));
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [shown]);

  if (measuring) {
    return (
      <div aria-hidden="true" className="@container h-0 overflow-hidden border-x border-transparent">
        <div ref={probeRef} className={MAP_AREA} />
      </div>
    );
  }
  if (!picture) return null;

  const directions = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;
  return (
    <div className="@container overflow-hidden rounded-2xl border border-border bg-card">
      <a
        href={directions}
        target="_blank"
        rel="noopener noreferrer"
        className="block focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ring"
      >
        {/* object-contain: a crop or a stretch would lose Google's logo and map credit. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: address, which next/image can't resize */}
        <img
          ref={areaRef}
          src={picture.src}
          alt={`Map of ${picture.address} (opens Google Maps)`}
          onError={() => setPicture(null)}
          className={cn(MAP_AREA, "block bg-muted object-contain")}
        />
      </a>
      <div className="flex items-center justify-between gap-3 px-4 py-2">
        <span className="min-w-0 truncate font-sans text-base text-muted-foreground">{picture.address}</span>
        <a
          href={directions}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap font-sans text-base font-semibold text-brand-primary-text hover:underline"
        >
          Directions
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">(opens Google Maps)</span>
        </a>
      </div>
    </div>
  );
}
