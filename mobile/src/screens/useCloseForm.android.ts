import { useBackWhileOpen } from "@/shared/useBackWhileOpen";

/** The iPhone's close, skipped when Back already closed the form mid-save: it would take the page beneath too. */
export function useCloseForm(): () => void {
  const back = useBackWhileOpen();
  return () => void back();
}
