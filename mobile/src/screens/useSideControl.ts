import type { ReactNode } from "react";
import { Platform } from "react-native";

import { useStacked } from "@/ui/AdaptiveRow";

/** Where a `Row` puts a word button: beside its text, or on Android under it at large text, where the button would squeeze the name. */
export function useSideControl(): (control: ReactNode) => { trailing: ReactNode } | { below: ReactNode } {
  const stacked = useStacked();
  return (control) => (Platform.OS === "android" && stacked ? { below: control } : { trailing: control });
}
