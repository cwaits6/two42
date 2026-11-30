"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The visible required marker. Hidden from assistive tech: the control
 * carries `required` or `aria-required`, so a screen reader says "required"
 * instead of reading the asterisk out.
 */
function RequiredMark() {
  return (
    <span data-slot="required-mark" aria-hidden="true" className="text-destructive">
      *
    </span>
  )
}

/** Explains the marker; goes at the top of a form with a required field, before the first field. */
function RequiredLegend({ className }: { className?: string }) {
  return (
    <p data-slot="required-legend" className={cn("text-base text-muted-foreground", className)}>
      <RequiredMark /> Required
    </p>
  )
}

function Label({
  className,
  required = false,
  children,
  ...props
}: React.ComponentProps<"label"> & { required?: boolean }) {
  return (
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-base leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className
      )}
      {...props}
    >
      {required ? (
        // One inline run joined by a no-break space, so a label that wraps keeps its mark beside the last word.
        // The space is hidden with the mark so the control's accessible name stays exactly the field name.
        <span>
          {children}
          <span aria-hidden="true">{"\u00a0"}</span>
          <RequiredMark />
        </span>
      ) : (
        children
      )}
    </label>
  )
}

export { Label, RequiredLegend, RequiredMark }
