import { useEffect, useState } from "react";

type Phase = "closed" | "wanted" | "mounting" | "landed" | "failed" | "open";

/**
 * Holds a form inside a page back until the page has read again, so it opens on what is saved now
 * and never on a copy from an earlier opening. `which` names the form that would show, null for none;
 * each change of it is an opening. Once open, nothing here closes it or reads again.
 */
export function useFreshOpening(
  which: string | null,
  {
    readNow,
    confirmed,
    stale,
    partFailed,
    hold = false,
  }: {
    readNow: () => Promise<boolean>;
    /** The page's first read of this opening, which a form open from the start waits for. */
    confirmed: boolean;
    stale: string | null;
    /** The read landed without the part the form is about. */
    partFailed: boolean;
    /** Something under way, such as a save, may show or hide the form for a moment: that isn't an opening. */
    hold?: boolean;
  },
): { status: "closed" | "reading" | "failed" | "open"; retry: () => void } {
  const [at, setAt] = useState<{ which: string | null; phase: Phase }>({ which, phase: which === null ? "closed" : "mounting" });
  if (!hold && which !== at.which) setAt({ which, phase: which === null ? "closed" : "wanted" });
  else if (at.phase === "mounting" && (confirmed || stale !== null)) setAt({ ...at, phase: confirmed ? "landed" : "failed" });
  else if (at.phase === "landed") setAt({ ...at, phase: partFailed ? "failed" : "open" });

  const reading = at.phase === "wanted" ? at : null;
  useEffect(() => {
    if (!reading) return;
    void readNow().then((landed) => setAt((now) => (now === reading ? { ...now, phase: landed ? "landed" : "failed" } : now)));
  }, [reading, readNow]);

  return {
    status: at.phase === "closed" || at.phase === "failed" || at.phase === "open" ? at.phase : "reading",
    retry: () => setAt((now) => (now.phase === "failed" ? { ...now, phase: "wanted" } : now)),
  };
}
