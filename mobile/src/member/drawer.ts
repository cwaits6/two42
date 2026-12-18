import { createContext, useContext } from "react";

export type DrawerControl = { open: () => void };

/** Opens the group's navigation drawer. Only Android has one; elsewhere `open` does nothing. */
export const DrawerContext = createContext<DrawerControl>({ open: () => {} });

export function useDrawer(): DrawerControl {
  return useContext(DrawerContext);
}
