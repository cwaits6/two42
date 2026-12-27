"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

/**
 * Letter pages put on the document alone while the browser prints: `.print-root` in globals.css
 * hides everything else. The dialog opens once the pages are on the document, and `onDone` drops
 * them when it closes, printed or cancelled; some browsers return from print() before then. Keep
 * `onDone` the same between renders, or the dialog opens again. `body` must already be escaped.
 */
export function PrintRoot({ css, body, onDone }: { css: string; body: string; onDone: () => void }) {
  useEffect(() => {
    window.addEventListener("afterprint", onDone);
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", onDone);
    };
  }, [css, body, onDone]);

  return createPortal(
    <div className="print-root">
      <style>{`@page { size: letter; margin: 0; } ${css}`}</style>
      <div dangerouslySetInnerHTML={{ __html: body }} />
    </div>,
    document.body,
  );
}
