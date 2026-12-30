"use client";

import { useEffect, useState } from "react";
import { canUsePasskeys, passkeysOn } from "@/lib/auth/passkeys";

/** Whether passkeys are on, and whether this browser can use one; null while that isn't known. */
export function usePasskeysOn(): { on: boolean; can: boolean } | null {
  const [known, setKnown] = useState<{ on: boolean; can: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([passkeysOn(), canUsePasskeys()]).then(([on, can]) => {
      if (live) setKnown({ on, can });
    });
    return () => {
      live = false;
    };
  }, []);
  return known;
}
