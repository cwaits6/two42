"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { CoverPhotoCropStep } from "@/components/events/CoverPhotoCropStep";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ADD_COVER,
  CHANGE_COVER,
  COVER_DESCRIPTION_HELP,
  COVER_DESCRIPTION_LABEL,
  COVER_DESCRIPTION_LIMIT,
  COVER_UPLOAD_FAILED,
  REMOVE_COVER,
  type CoverDraft,
  type CoverShape,
} from "@/lib/events/coverPhoto";
import { cn } from "@/lib/utils";

/** The cover photo on the event form. Nothing is stored until the form is saved. */
export function CoverPhotoField({
  value,
  onChange,
  stored = null,
}: {
  value: CoverDraft<File>;
  onChange: (next: CoverDraft<File>) => void;
  /** The photo the event has; `src` is null when its link couldn't be made, and the controls still work. */
  stored?: { src: string | null; shape: CoverShape } | null;
}) {
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // One button for Add and Change, so focus comes back to it after the crop step.
  const pick = useRef<HTMLButtonElement>(null);

  const picked = typeof value.photo === "object" ? value.photo : null;
  const pickedSrc = useMemo(() => (picked ? URL.createObjectURL(picked.picked) : null), [picked]);
  useEffect(() => () => {
    if (pickedSrc) URL.revokeObjectURL(pickedSrc);
  }, [pickedSrc]);

  const has = value.photo !== "none";
  const src = picked ? pickedSrc : value.photo === "stored" ? stored?.src : null;
  const shape = picked?.shape ?? stored?.shape;

  return (
    <div className="space-y-4">
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL or a signed link
        <img
          src={src}
          alt={value.description.trim()}
          className={cn(
            "rounded-xl border border-border object-cover",
            shape === "wide" ? "aspect-video w-full max-w-sm" : "aspect-[5/7] w-44",
          )}
        />
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button ref={pick} type="button" variant="outline" onClick={() => input.current?.click()}>
          <ImagePlus aria-hidden="true" />
          {has ? CHANGE_COVER : ADD_COVER}
        </Button>
        {has && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onChange({ photo: "none", description: "" });
              pick.current?.focus();
            }}
          >
            {REMOVE_COVER}
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        data-testid="cover-photo-input"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          // Cleared so picking the same file again still fires a change.
          e.target.value = "";
          if (chosen) setFile(chosen);
        }}
      />
      {has && (
        <div className="space-y-2">
          <Label htmlFor="cover_photo_description" className="text-lg">{COVER_DESCRIPTION_LABEL}</Label>
          <Textarea
            id="cover_photo_description"
            rows={2}
            maxLength={COVER_DESCRIPTION_LIMIT}
            className="text-lg"
            value={value.description}
            aria-describedby="cover_photo_description-help"
            onChange={(e) => onChange({ ...value, description: e.target.value })}
          />
          <p id="cover_photo_description-help" className="text-base text-muted-foreground">{COVER_DESCRIPTION_HELP}</p>
        </div>
      )}
      {file && (
        <CoverPhotoCropStep
          file={file}
          returnFocusRef={pick}
          onSave={(cropped, chosenShape) => onChange({ ...value, photo: { picked: cropped, shape: chosenShape } })}
          onLoadError={() => toast.error(COVER_UPLOAD_FAILED)}
          onClosed={() => setFile(null)}
        />
      )}
    </div>
  );
}
