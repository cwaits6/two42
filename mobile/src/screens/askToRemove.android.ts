import { showActionSheet } from "@/ui/actionSheet";

/**
 * The iPhone's question as a Material sheet: Android's alert can't draw a red button. Back and a tap
 * outside the sheet answer Cancel.
 */
export function askToRemove(title: string, message: string | undefined, confirm: string, onConfirm: () => void): void {
  showActionSheet(
    { title, message, options: [confirm, "Cancel"], destructiveButtonIndex: 0, cancelButtonIndex: 1 },
    (index) => {
      if (index === 0) onConfirm();
    },
  );
}
