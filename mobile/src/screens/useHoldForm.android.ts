import { usePreventRemove } from "expo-router";
import { useEffect, useState } from "react";

import { HOLD_MS } from "./holdLimits";

/**
 * Keeps a page open while it saves. The page beneath reads its details again as soon as it shows,
 * so a form left mid-save would show the old ones, and a save that failed would tell nobody.
 *
 * The router refuses Back and the top bar's arrow. Hiding the arrow instead would change the native
 * header just as a saved form closes, which can crash the app.
 *
 * Android's fetch has no deadline of its own, so after `limitMs` a request that stalls lets go of the
 * page. The request itself is left alone: it may still land, and a second try could add someone twice.
 */
export function useHoldForm(busy: boolean, limitMs = HOLD_MS): void {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setExpired(true), limitMs);
    return () => {
      clearTimeout(timer);
      setExpired(false);
    };
  }, [busy, limitMs]);
  usePreventRemove(busy && !expired, () => {});
}

/** Nothing: `useHoldForm` holds the arrow without a header option. */
export function arrowWhile(_busy: boolean): { headerBackVisible?: boolean } {
  return {};
}
