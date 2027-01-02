import { usePreventRemove, useRoute } from "expo-router";
import { useEffect, useState } from "react";

import { HOLD_MS } from "./holdLimits";

/** The holds in place now, by the page each one keeps open. */
const holds = new Map<() => void, string>();

/**
 * Lets go of every hold on a page whose form has saved and is closing. The router would otherwise
 * refuse that close too, while another write on the page, such as a photo, is still on its way.
 */
export function letGoOfPage(routeKey: string): void {
  for (const [letGo, key] of holds) if (key === routeKey) letGo();
}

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
  const { key } = useRoute();
  const [released, setReleased] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const letGo = () => setReleased(true);
    const timer = setTimeout(letGo, limitMs);
    holds.set(letGo, key);
    return () => {
      clearTimeout(timer);
      holds.delete(letGo);
      setReleased(false);
    };
  }, [busy, key, limitMs]);
  usePreventRemove(busy && !released, () => {});
}

/** Nothing: `useHoldForm` holds the arrow without a header option. */
export function arrowWhile(_busy: boolean): { headerBackVisible?: boolean } {
  return {};
}
