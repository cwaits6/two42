"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { NewEventForm } from "@/components/events/NewEventForm";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import type { EventCopySource } from "@/lib/events/copySource";
import { groupPath } from "@/lib/groups/active";
import { logError } from "@/lib/log";

type FormProps = Omit<ComponentProps<typeof NewEventForm>, "copy">;

async function photoFile(src: string): Promise<File> {
  const response = await fetch(src);
  if (!response.ok) throw Object.assign(new Error("Photo download failed"), { status: response.status });
  return new File([await response.blob()], "cover.jpg", { type: "image/jpeg" });
}

/**
 * Add event started from another event. The form holds the photo itself and not a link to the first event's
 * file, so a later change or deletion there never reaches the copy.
 */
export function CopyEventLoader({ copy, ...form }: FormProps & { copy: EventCopySource }) {
  // What the page read when it opened; a later read never replaces what the host has typed over.
  const [source, setSource] = useState(copy);
  const [photo, setPhoto] = useState<File | "loading" | "failed" | null>(copy.cover ? "loading" : null);

  // Try again reads the page again, which signs a new link.
  if (photo === "failed" && copy !== source) {
    setSource(copy);
    setPhoto(copy.cover ? "loading" : null);
  }

  useEffect(() => {
    if (!source.cover) return;
    let stale = false;
    photoFile(source.cover.src).then(
      (file) => {
        if (!stale) setPhoto(file);
      },
      (error) => {
        if (stale) return;
        logError("Failed to load the cover photo to copy", error, { route: "/g/[groupId]/calendar/new" });
        setPhoto("failed");
      },
    );
    return () => {
      stale = true;
    };
  }, [source]);

  if (photo === "loading" || photo === "failed") {
    return (
      <PageContainer size="reading">
        <PageHeader title="Add event" backHref={groupPath(form.groupId, "/calendar")} backLabel="Back to Calendar" />
        {photo === "failed" ? <ErrorState thing="the event" /> : <LoadingState thing="the form" />}
      </PageContainer>
    );
  }
  return <NewEventForm {...form} copy={{ ...source, photo }} />;
}
