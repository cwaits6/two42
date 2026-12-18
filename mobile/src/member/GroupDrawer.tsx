import type { ReactNode } from "react";

/** The iPhone moves around by its tab bar alone; the Android file beside this one adds the drawer. */
export function GroupDrawer({ children }: { children: ReactNode }) {
  return children;
}
