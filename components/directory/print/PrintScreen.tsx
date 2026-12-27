"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { contactListHtml } from "@/lib/directory/print/contactListHtml";
import { contactListPages } from "@/lib/directory/print/contactListPages";
import { contactListPhotos } from "@/lib/directory/print/contactListPhotos";
import {
  CONTACT_LIST,
  GROUPS_HEADING,
  PRINT_LABEL,
  WITHOUT_PHOTOS,
  WITH_PHOTOS,
  canPrint,
  printMessage,
  readContactList,
  type PrintStatus,
} from "@/components/directory/print/printFlow";

// Photos print small, so a list of hundreds stays a document the browser can print.
const PHOTO_WIDTH = 160;
const PHOTO_WAIT_MS = 20_000;

/** The photo redrawn as a small JPEG; null when it doesn't load. */
function shrinkPhoto(link: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(null), PHOTO_WAIT_MS);
    const done = (photo: string | null) => {
      clearTimeout(timer);
      resolve(photo);
    };
    image.crossOrigin = "anonymous";
    image.onerror = () => done(null);
    image.onload = () => {
      try {
        const scale = Math.min(1, PHOTO_WIDTH / (image.naturalWidth || PHOTO_WIDTH));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return done(null);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        done(canvas.toDataURL("image/jpeg", 0.8));
      } catch {
        done(null);
      }
    };
    image.src = link;
  });
}

const WHAT_TO_PRINT = [{ value: "contact-list", label: CONTACT_LIST }] as const;
const PHOTO_CHOICES = [
  { value: true, label: WITH_PHOTOS },
  { value: false, label: WITHOUT_PHOTOS },
] as const;

const rowClass = "flex min-h-12 cursor-pointer items-center gap-3 py-2 text-base font-medium";
const radioClass = "h-5 w-5 shrink-0 accent-brand-primary";
const legendClass = "mb-2 font-serif text-xl font-medium";

/**
 * The print screen: what to print, which of the member's groups, and photos or not. Print reads
 * the list once, loads its photos, then opens the browser's print dialog with only the list on
 * the page. Every failure is a message here that keeps the choices.
 */
export function PrintScreen({ groupId, groups }: { groupId: string; groups: { id: string; name: string }[] }) {
  const [what, setWhat] = useState<(typeof WHAT_TO_PRINT)[number]["value"]>("contact-list");
  const [chosen, setChosen] = useState<string[]>([groupId]);
  const [withPhotos, setWithPhotos] = useState(true);
  const [status, setStatus] = useState<PrintStatus>("idle");
  const [printing, setPrinting] = useState<{ css: string; body: string } | null>(null);
  const running = useRef(false);

  // One list at a time: a second tap while one is being made does nothing.
  async function print() {
    if (running.current || chosen.length === 0) return;
    running.current = true;
    setStatus("making");
    setPrinting(null);
    try {
      const read = await readContactList(groupId, chosen, withPhotos);
      if (read.status !== "ready") return setStatus(read.status);
      const photos = withPhotos ? await contactListPhotos(read.list, shrinkPhoto) : {};
      const pages = contactListPages(read.list, { withPhotos, photos });
      setPrinting(contactListHtml(read.list, pages, { withPhotos, photos }));
    } catch {
      setStatus("failed");
    } finally {
      running.current = false;
    }
  }

  // The dialog opens once the list is on the page. The list is dropped when the dialog closes,
  // printed or cancelled; some browsers return from print() before then, so it is not dropped here.
  useEffect(() => {
    if (!printing) return;
    const drop = () => setPrinting(null);
    window.addEventListener("afterprint", drop);
    const frame = requestAnimationFrame(() => {
      setStatus("idle");
      window.print();
    });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", drop);
    };
  }, [printing]);

  const message = printMessage(status, chosen.length);
  const busy = status === "making";
  const toggle = (id: string, on: boolean) => {
    setStatus((s) => (s === "making" ? s : "idle"));
    setChosen((ids) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id)));
  };

  return (
    <>
      <Card>
        <CardContent className="space-y-8">
          <div className="grid gap-8 lg:grid-cols-3">
            <fieldset disabled={busy}>
              <legend className={legendClass}>What to print</legend>
              {WHAT_TO_PRINT.map((option) => (
                <label key={option.value} className={rowClass}>
                  <input
                    type="radio"
                    name="print-what"
                    className={radioClass}
                    checked={what === option.value}
                    onChange={() => setWhat(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            <fieldset disabled={busy}>
              <legend className={legendClass}>{GROUPS_HEADING}</legend>
              {groups.map((group) => (
                <label key={group.id} className={rowClass}>
                  <Checkbox
                    checked={chosen.includes(group.id)}
                    disabled={busy}
                    onCheckedChange={(on) => toggle(group.id, on === true)}
                  />
                  <span className="min-w-0 break-words">{group.name}</span>
                </label>
              ))}
            </fieldset>
            <fieldset disabled={busy}>
              <legend className={legendClass}>Photos</legend>
              {PHOTO_CHOICES.map((option) => (
                <label key={option.label} className={rowClass}>
                  <input
                    type="radio"
                    name="print-photos"
                    className={radioClass}
                    checked={withPhotos === option.value}
                    onChange={() => {
                      setStatus("idle");
                      setWithPhotos(option.value);
                    }}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <Button type="button" disabled={!canPrint(status, chosen.length)} onClick={() => void print()}>
              <Printer aria-hidden="true" />
              {PRINT_LABEL}
            </Button>
            <p
              role={message?.kind === "error" ? "alert" : "status"}
              className={message?.kind === "error" ? "text-base text-destructive" : "text-base text-muted-foreground"}
            >
              {message?.text}
            </p>
          </div>
        </CardContent>
      </Card>
      {printing &&
        createPortal(
          <div className="print-root">
            <style>{`@page { size: letter; margin: 0; } ${printing.css}`}</style>
            {/* Built by contactListHtml(), which escapes every value and takes only the photos made above. */}
            <div dangerouslySetInnerHTML={{ __html: printing.body }} />
          </div>,
          document.body,
        )}
    </>
  );
}
