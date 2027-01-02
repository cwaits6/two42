import { useRoute } from "expo-router";

import { useBackWhileOpen } from "@/shared/useBackWhileOpen";

import { letGoOfPage } from "./useHoldForm.android";

/** The iPhone's close, skipped when the form is no longer the page on screen, such as after a notification opened another: it would close that one. */
export function useCloseForm(): () => void {
  const back = useBackWhileOpen();
  const { key } = useRoute();
  return () => {
    if (back()) letGoOfPage(key);
  };
}
