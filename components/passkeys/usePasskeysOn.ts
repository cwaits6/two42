"use client";

import { useEffect, useState } from "react";
import { canUsePasskeys, passkeysOn } from "@/lib/auth/passkeys";

/** Whether passkeys are on (null when the server didn't say), and whether this browser can use one; null until it has asked. */
export function usePasskeysOn(): { on: boolean | null; can: boolean } | null {
  const [known, setKnown] = useState<{ on: boolean | null; can: boolean } | null>(null);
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
