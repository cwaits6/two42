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
import { nameCardPhotos } from "@/lib/directory/print/nameCardPhotos";
import { nameCardsHtml, type NameCardStyle } from "@/lib/directory/print/nameCardsHtml";
import {
  BOTH_SIDES,
  BOTH_SIDES_HELP,
  CONTACT_LIST,
  FOLD_IN_HALF,
  FOLD_IN_HALF_HELP,
  GROUPS_HEADING,
  NAME_CARDS,
  NAME_CARDS_INCLUDE_HIDDEN,
  PRINT_LABEL,
  WITHOUT_PHOTOS,
  WITH_PHOTOS,
  canPrint,
  nameCardsMessage,
  printMessage,
  readContactList,
  readNameCards,
  type PrintStatus,
} from "@/components/directory/print/printFlow";

// No wider than each format prints them, so a list of hundreds stays a document the browser can print.
const LIST_PHOTO_WIDTH = 160;
const CARD_PHOTO_WIDTH = 640;
const PHOTO_WAIT_MS = 20_000;

/** The photo redrawn as a small JPEG; null when it doesn't load. */
function shrinkPhoto(link: string, width: number): Promise<string | null> {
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
        const scale = Math.min(1, width / (image.naturalWidth || width));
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

/** Every photo on the print, drawn or given up on, so none is still blank when the dialog opens. */
async function photosDrawn(): Promise<void> {
  const images = Array.from(document.querySelectorAll<HTMLImageElement>(".print-root img"));
  await Promise.all(images.map((image) => image.decode?.().catch(() => undefined)));
}

const WHAT_TO_PRINT = [
  { value: "contact-list", label: CONTACT_LIST },
  { value: "name-cards", label: NAME_CARDS },
] as const;
const CARD_STYLES: { value: NameCardStyle; label: string; help: string }[] = [
  { value: "fold", label: FOLD_IN_HALF, help: FOLD_IN_HALF_HELP },
  { value: "both-sides", label: BOTH_SIDES, help: BOTH_SIDES_HELP },
];
const PHOTO_CHOICES = [
  { value: true, label: WITH_PHOTOS },
  { value: false, label: WITHOUT_PHOTOS },
] as const;

const rowClass = "flex min-h-12 cursor-pointer items-center gap-3 py-2 text-base font-medium";
const radioClass = "h-5 w-5 shrink-0 accent-brand-primary";
const helpClass = "pb-2 pl-8 text-base text-muted-foreground";
const legendClass = "mb-2 font-serif text-xl font-medium";

/**
 * The print screen: what to print, which of the member's groups, and photos or not, or the name
 * cards' style. Print reads the people once, loads their photos, then opens the browser's print
 * dialog with only the list or the cards on the page. Every failure is a message here that keeps the choices.
 */
export function PrintScreen({ groupId, groups }: { groupId: string; groups: { id: string; name: string }[] }) {
  const [what, setWhat] = useState<(typeof WHAT_TO_PRINT)[number]["value"]>("contact-list");
  const [chosen, setChosen] = useState<string[]>([groupId]);
  const [withPhotos, setWithPhotos] = useState(true);
  const [cardStyle, setCardStyle] = useState<NameCardStyle>("fold");
  const [status, setStatus] = useState<PrintStatus>("idle");
  const [printing, setPrinting] = useState<{ css: string; body: string } | null>(null);
  const running = useRef(false);

  async function makeContactList() {
    const read = await readContactList(groupId, chosen, withPhotos);
    if (read.status !== "ready") return setStatus(read.status);
    const photos = withPhotos ? await contactListPhotos(read.list, (link) => shrinkPhoto(link, LIST_PHOTO_WIDTH)) : {};
    const pages = contactListPages(read.list, { withPhotos, photos });
    const { css, body } = contactListHtml(read.list, pages, { withPhotos, photos });
    setPrinting({ css: `@page { size: letter; margin: 0; } ${css}`, body });
  }

  async function makeNameCards() {
    const read = await readNameCards(groupId, chosen);
    if (read.status !== "ready") return setStatus(read.status);
    const photos = await nameCardPhotos(read.cards, (link) => shrinkPhoto(link, CARD_PHOTO_WIDTH));
    setPrinting(nameCardsHtml(read.cards, { style: cardStyle, photos }));
  }

  // One at a time: a second tap while one is being made does nothing.
  async function print() {
    if (running.current || chosen.length === 0) return;
    running.current = true;
    setStatus("making");
    setPrinting(null);
    try {
      await (what === "name-cards" ? makeNameCards() : makeContactList());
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
    // The person can also print from the keyboard before the dialog opens here, so closing it ends the wait too.
    let dropped = false;
    const drop = () => {
      dropped = true;
      setPrinting(null);
      setStatus("idle");
    };
    window.addEventListener("afterprint", drop);
    const frame = requestAnimationFrame(async () => {
      await photosDrawn();
      if (dropped) return;
      setStatus("idle");
      window.print();
    });
    return () => {
      dropped = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", drop);
    };
  }, [printing]);

  const message = (what === "name-cards" ? nameCardsMessage : printMessage)(status, chosen.length);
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
                    aria-describedby={option.value === "name-cards" && what === "name-cards" ? "name-cards-help" : undefined}
                    onChange={() => {
                      setStatus("idle");
                      setWhat(option.value);
                    }}
                  />
                  <span id={`print-${option.value}`}>{option.label}</span>
                </label>
              ))}
              {what === "name-cards" && (
                <>
                  <p id="name-cards-help" className={helpClass}>
                    {NAME_CARDS_INCLUDE_HIDDEN}
                  </p>
                  <div role="radiogroup" aria-labelledby="print-name-cards" className="pl-8">
                    {CARD_STYLES.map((option) => (
                      <div key={option.value}>
                        <label className={rowClass}>
                          <input
                            type="radio"
                            name="print-card-style"
                            className={radioClass}
                            checked={cardStyle === option.value}
                            aria-describedby={`card-style-${option.value}`}
                            onChange={() => {
                              setStatus("idle");
                              setCardStyle(option.value);
                            }}
                          />
                          {option.label}
                        </label>
                        <p id={`card-style-${option.value}`} className={helpClass}>
                          {option.help}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              )}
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
            {what === "contact-list" && (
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
            )}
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
            <style>{printing.css}</style>
            {/* Built by contactListHtml() or nameCardsHtml(), which escape every value and take only the photos made above. */}
            <div dangerouslySetInnerHTML={{ __html: printing.body }} />
          </div>,
          document.body,
        )}
    </>
  );
}
