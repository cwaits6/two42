import { useEffect, useRef } from "react";

/** Runs `run` each time `value` changes after the first render, such as a count of the page's pulls to refresh. */
export function useWhenChanged(value: unknown, run: () => void): void {
  const seen = useRef(value);
  useEffect(() => {
    if (Object.is(seen.current, value)) return;
    seen.current = value;
    run();
  });
}
