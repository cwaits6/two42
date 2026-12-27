import { SAVE_EVERYONE } from "@/screens/saveEveryone";
import { PRINT_LABEL } from "@/shared/printFlow";

/** The group directory's More menu. Print makes a PDF with a module only the iPhone app has. */
export function directoryMoreItems(
  os: string,
  actions: { saveEveryone: () => void; print: () => void },
): { label: string; onPress: () => void }[] {
  return [
    { label: SAVE_EVERYONE, onPress: actions.saveEveryone },
    ...(os === "ios" ? [{ label: PRINT_LABEL, onPress: actions.print }] : []),
  ];
}
