import { useEffect, type ReactNode } from "react";
import { AppState } from "react-native";

import { useStore } from "@/shared/store";

import { updateCheck } from "./updateCheck";
import { UpdateScreen } from "./UpdateScreen";

// Asked as the bundle loads, so the answer is usually in before the splash hides.
void updateCheck.check();

/**
 * Shows only the update screen once the server says this version is too old,
 * and its children untouched otherwise, including while the answer is
 * unknown. Asks again each time the app returns to the foreground.
 */
export function UpdateGate({ children }: { children: ReactNode }) {
  const status = useStore(updateCheck);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void updateCheck.check();
    });
    return () => subscription.remove();
  }, []);

  return status === "required" ? <UpdateScreen /> : children;
}
