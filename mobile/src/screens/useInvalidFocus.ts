import { useRef } from "react";
import type { TextInputInstance } from "react-native";

/**
 * Moves focus to the first field a failed save marked, so the message is not
 * left out of view above the button. `order` is the order the form shows its
 * fields in; one that is locked or hidden has no input and is passed over.
 */
export function useInvalidFocus<K extends string>(order: readonly K[]) {
  const inputs = useRef<Partial<Record<K, TextInputInstance | null>>>({});
  return {
    inputRef: (key: K) => (input: TextInputInstance | null) => {
      inputs.current[key] = input;
    },
    focusFirst: (errors: Partial<Record<K, string>>) => {
      const first = order.find((key) => errors[key] && inputs.current[key]);
      if (first) inputs.current[first]?.focus();
    },
  };
}
