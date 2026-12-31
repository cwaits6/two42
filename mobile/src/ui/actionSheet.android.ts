import { createStore, type Store } from "@/shared/store";

import type { ActionSheetOptions } from "./actionSheet";

export type SheetRequest = {
  id: number;
  options: ActionSheetOptions;
  /** Takes the sheet away and answers with the choice at `index`, or as Cancel when there is none. Only the first call counts. */
  answer: (index?: number) => void;
};

const held = createStore<SheetRequest | null>(null);
let last = 0;

/** The sheet on screen, which `ActionSheetHost` draws. */
export const sheetRequest: Pick<Store<SheetRequest | null>, "get" | "subscribe"> = held;

/** The same choices as the iPhone sheet, in a Material bottom sheet. */
export function showActionSheet(options: ActionSheetOptions, onChoose: (index: number) => void): void {
  held.get()?.answer();
  let answered = false;
  const request: SheetRequest = {
    id: ++last,
    options,
    answer(index = options.cancelButtonIndex) {
      if (answered) return;
      answered = true;
      if (held.get() === request) held.set(null);
      if (index !== undefined) onChoose(index);
    },
  };
  held.set(request);
}
