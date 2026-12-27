"use client";

import { PhotoCropDialog, type PhotoCropStepProps } from "@/components/ui/PhotoCropDialog";
import { AVATAR_FRAME, renderCrop } from "@/lib/avatarCrop";

export type AvatarCropStepProps = Omit<PhotoCropStepProps, "onSave"> & { onSave: (cropped: File) => Promise<void> };

export function AvatarCropStep(props: AvatarCropStepProps) {
  return (
    <PhotoCropDialog
      {...props}
      frame={AVATAR_FRAME}
      render={renderCrop}
      overlay={
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_200px] shadow-foreground/50 ring-2 ring-background"
        />
      }
    />
  );
}
