import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useRef } from "react";

/**
 * Goes back once a save lands, unless the screen was left or lost focus while it waited: a second
 * back would close the page beneath it, or a page in the tab the member moved to.
 */
export function useBackWhileOpen(): () => void {
  const router = useRouter();
  const focused = useIsFocused();
  const open = useRef(focused);
  useEffect(() => {
    open.current = focused;
    return () => {
      open.current = false;
    };
  }, [focused]);
  return () => {
    if (open.current) router.back();
  };
}
