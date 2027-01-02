import { alertWords } from "@/ui/alertWords";

import { showDialog } from "./churchAdmin/dialog";

/** The iPhone's message, whole at any length, since Android cuts a title short. Back closes it too. */
export function showMessage(message: string): void {
  showDialog(...alertWords(message, undefined, "two42"));
}
