import { useState } from "react";

/** A value the page read, and what this block has saved since; a newer read wins. */
export function useStored<T>(read: T): [T, (next: T) => void] {
  const content = JSON.stringify(read);
  const [held, setHeld] = useState(content);
  const [stored, setStored] = useState(read);
  if (held !== content) {
    setHeld(content);
    setStored(read);
    return [read, setStored];
  }
  return [stored, setStored];
}
