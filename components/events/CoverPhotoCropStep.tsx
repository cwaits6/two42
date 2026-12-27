"use client";

import { useState } from "react";
import { PhotoCropDialog, type PhotoCropStepProps } from "@/components/ui/PhotoCropDialog";
import { Segmented } from "@/components/ui/segmented";
import { drawCrop } from "@/lib/drawCrop";
import { COVER_EDGE, SHAPE_CHOICES, SHAPE_LABEL, SHAPE_RATIO, startingShape, type CoverShape } from "@/lib/events/coverPhoto";
import { outputSize, sourceArea, type CropState, type Frame } from "@/lib/photoCrop";

// Both fit a 320 px wide window, and Card one that is 390 px high.
const FRAMES: Record<CoverShape, Frame> = {
  wide: { width: 288, height: 288 / SHAPE_RATIO.wide },
  card: { width: 336 * SHAPE_RATIO.card, height: 336 },
};

function renderCover(shape: CoverShape) {
  return (img: HTMLImageElement, crop: CropState) => {
    const area = sourceArea(FRAMES[shape], img.naturalWidth, img.naturalHeight, crop);
    return drawCrop(img, area, outputSize(area, COVER_EDGE), "cover.jpg");
  };
}

/** The crop step for an event's cover photo, starting on the shape closer to the picked picture. */
export function CoverPhotoCropStep({
  onSave,
  ...step
}: Omit<PhotoCropStepProps, "onSave"> & { onSave: (cropped: File, shape: CoverShape) => void }) {
  const [shape, setShape] = useState<CoverShape>("wide");
  return (
    <PhotoCropDialog
      {...step}
      frame={FRAMES[shape]}
      onLoaded={(width, height) => setShape(startingShape(width, height))}
      render={renderCover(shape)}
      onSave={(cropped) => onSave(cropped, shape)}
    >
      <div className="space-y-1">
        <span aria-hidden="true" className="block text-base font-medium">{SHAPE_LABEL}</span>
        <Segmented label={SHAPE_LABEL} options={SHAPE_CHOICES} value={shape} onChange={setShape} />
      </div>
    </PhotoCropDialog>
  );
}
