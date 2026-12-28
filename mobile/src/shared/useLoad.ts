import { useReads } from "./useReads";

export type { Loaded } from "./useReads";

/**
 * Runs a read when the screen mounts and whenever `deps` change, and again on
 * reload() or refresh(). A failed read keeps the reference it was logged
 * under, for the failed state to show; a failed refresh keeps what is on
 * screen. reload() and refresh() keep the same identity across renders and
 * always start a new read, so a copy held from an earlier render still works.
 *
 * For an edit form, or an Add or Send page: every opening shows its loading state and
 * reads again, so nobody saves over another person's change from an old value. Every
 * other page uses useKeptLoad, and pageLoads.test.ts checks which is which.
 */
export function useLoad<T>(read: () => Promise<T>, deps: readonly unknown[], route: string) {
  const { state, refreshing, reload, refresh, setData, updateData } = useReads(read, deps, route, null);
  return { state, refreshing, reload, refresh, setData, updateData };
}
