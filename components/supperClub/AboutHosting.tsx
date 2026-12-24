"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const TEXT = "whitespace-pre-wrap break-words text-lg";

/** What hosting a supper means, in full, on the Supper club page. */
export function AboutHostingSection({ text }: { text: string | null }) {
  if (!text?.trim()) return null;
  return (
    <section className="mt-8 space-y-3">
      <h2 className="text-2xl font-bold">About hosting</h2>
      <p className={TEXT}>{text}</p>
    </section>
  );
}

/** The same text in the sign-up form: four lines, then Read more, which leaves it open. */
export function AboutHostingPreview({ text }: { text: string | null }) {
  const body = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const shown = Boolean(text?.trim());

  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    let live = true;
    const measure = () => {
      if (live) setOverflows(el.scrollHeight > el.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // A font that loads late can add lines while the clamped height stays the same.
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [open, text]);

  if (!shown) return null;
  return (
    <section className="space-y-2">
      <h2 className="font-sans text-lg font-semibold">About hosting</h2>
      <p ref={body} tabIndex={-1} className={`${TEXT} outline-none ${open ? "" : "line-clamp-4"}`}>
        {text}
      </p>
      {overflows && !open && (
        <Button
          type="button"
          variant="link"
          size="lg"
          className="px-0"
          onClick={() => {
            setOpen(true);
            // The button goes away, so the keyboard's place moves to the text it opened.
            body.current?.focus({ preventScroll: true });
          }}
        >
          Read more
        </Button>
      )}
    </section>
  );
}
