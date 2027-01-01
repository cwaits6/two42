import { useBackWhileOpen } from "@/shared/useBackWhileOpen";

/** The iPhone's close, skipped when the form is no longer the page on screen, such as after a notification opened another: it would close that one. */
export function useCloseForm(): () => void {
  const back = useBackWhileOpen();
  return () => void back();
}
