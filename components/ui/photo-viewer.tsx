"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

export interface PhotoViewerImage {
  /** A link the page already holds for the stored image; a private bucket's signed link. */
  src: string
  /** What the photo shows, e.g. "Photo of Sam Mockingham". */
  alt: string
  /** The viewer's name when the photo has no `alt`, which leaves the photo itself unread. */
  title?: string
}

interface PhotoViewerProps {
  images: PhotoViewerImage[]
  startIndex?: number
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where focus goes when the viewer closes; the element that opened it. */
  finalFocus?: React.RefObject<HTMLElement | null>
}

const control =
  "pointer-events-auto inline-flex size-11 items-center justify-center rounded-full bg-black/60 text-white outline-none hover:bg-black/80 focus-visible:ring-3 focus-visible:ring-white"

function PhotoViewerFrame({ images, startIndex }: { images: PhotoViewerImage[]; startIndex: number }) {
  const last = images.length - 1
  const [at, setIndex] = React.useState(Math.max(startIndex, 0))
  // Bounded on every render, since the list can get shorter while the viewer is open.
  const index = Math.min(at, last)
  const image = images[index]
  const many = images.length > 1
  const step = (by: number) => setIndex(Math.min(Math.max(index + by, 0), last))

  return (
    <div
      className="flex size-full items-center justify-center p-4"
      onKeyDown={
        many
          ? (e) => {
              if (e.key === "ArrowLeft") step(-1)
              if (e.key === "ArrowRight") step(1)
            }
          : undefined
      }
    >
      <DialogPrimitive.Title className="sr-only">{image.title ?? image.alt}</DialogPrimitive.Title>
      <DialogPrimitive.Close className={cn(control, "absolute top-3 right-3")}>
        <XIcon aria-hidden="true" />
        <span className="sr-only">Close</span>
      </DialogPrimitive.Close>
      {many && (
        <button
          type="button"
          aria-label="Previous photo"
          disabled={index === 0}
          onClick={() => step(-1)}
          className={cn(control, "absolute top-1/2 left-3 -translate-y-1/2 disabled:opacity-40")}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </button>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={image.src}
        alt={image.alt}
        className="pointer-events-auto max-h-full max-w-full rounded-lg object-contain"
      />
      {many && (
        <button
          type="button"
          aria-label="Next photo"
          disabled={index === last}
          onClick={() => step(1)}
          className={cn(control, "absolute top-1/2 right-3 -translate-y-1/2 disabled:opacity-40")}
        >
          <ChevronRightIcon aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

/**
 * Photos at full size over the page, one at a time. Takes a list and a start
 * index so a set of photos can share it; with one photo it shows no
 * Previous / Next.
 */
function PhotoViewer({ images, startIndex = 0, open, onOpenChange, finalFocus }: PhotoViewerProps) {
  if (images.length === 0) return null
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          data-slot="photo-viewer-backdrop"
          className="fixed inset-0 isolate z-50 bg-black/85 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        />
        {/* The popup lets presses through everywhere but the photo and the buttons,
            so a press beside the photo lands on the backdrop and closes the viewer. */}
        <DialogPrimitive.Popup
          data-slot="photo-viewer"
          finalFocus={finalFocus}
          className="pointer-events-none fixed inset-0 z-50 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        >
          <PhotoViewerFrame images={images} startIndex={startIndex} />
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

interface PhotoButtonProps {
  /** The link for the stored image. */
  src: string
  /** Who or what the photo shows; the button reads "View photo of <name>". */
  name: string
  className?: string
  /** The photo as the page shows it. */
  children: React.ReactNode
}

/** Wraps a photo on the page in a button that opens it in the viewer. Render it only where there is a photo. */
function PhotoButton({ src, name, className, children }: PhotoButtonProps) {
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-slot="photo-button"
        aria-label={`View photo of ${name}`}
        onClick={() => setOpen(true)}
        className={cn(
          "cursor-zoom-in outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          className
        )}
      >
        {children}
      </button>
      <PhotoViewer
        images={[{ src, alt: `Photo of ${name}` }]}
        open={open}
        onOpenChange={setOpen}
        finalFocus={trigger}
      />
    </>
  )
}

export { PhotoButton, PhotoViewer }
