import type { AlertButton } from "react-native";

import { createStore, type Store } from "@/shared/store";

import type { DialogArguments } from "./dialog";

export type DialogRequest = {
  id: number;
  title: string | undefined;
  message: string | undefined;
  buttons: AlertButton[];
  /** False keeps the dialog open on Back and on a tap outside it, until a button is chosen. */
  cancelable: boolean;
  /** Takes the dialog away, then runs the button at `index`, or none when it was dismissed. Only the first call counts. */
  answer: (index?: number) => void;
};

const held = createStore<readonly DialogRequest[]>([]);
let last = 0;

/** The dialogs asked for and not yet answered, in order. `DialogHost` draws the first. */
export const dialogRequests: Pick<Store<readonly DialogRequest[]>, "get" | "subscribe"> = held;

const words = ({ title, message, buttons, cancelable }: DialogRequest) =>
  JSON.stringify([title, message, cancelable, ...buttons.map(({ text }) => text)]);

/**
 * The same words and buttons as the iPhone's alert, in a Material dialog. With no buttons it has one, OK.
 * Unlike React Native's own alert here, Back and a tap outside close it unless `cancelable` is false.
 * Back or a button pressed twice before the dialog is drawn asks twice, so a question still waiting is not asked again.
 */
export function showDialog(...[title, message, buttons, options]: DialogArguments): void {
  const request: DialogRequest = {
    id: ++last,
    title: title || undefined,
    message: message || undefined,
    buttons: buttons?.length ? [...buttons] : [{ text: "OK" }],
    cancelable: options?.cancelable ?? true,
    answer(index) {
      if (!held.get().includes(request)) return;
      held.set(held.get().filter((other) => other !== request));
      if (index !== undefined) request.buttons[index]?.onPress?.();
    },
  };
  if (held.get().some((other) => words(other) === words(request))) return;
  held.set([...held.get(), request]);
}
