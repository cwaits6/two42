import { useCallback, useEffect, useRef, useState } from "react";

import { ReadError } from "@/data/backend";
import { logError } from "@/log";

import { measure } from "./measure";

export type Loaded<T> =
  | { status: "loading" }
  | { status: "failed"; reference: string }
  | { status: "ready"; data: T };

const LOADING = { status: "loading" } as const;

/**
 * Runs a read when the screen mounts and whenever `deps` change, and again on
 * reload() or refresh(). A failed read keeps the reference it was logged
 * under, for the failed state to show; a failed refresh keeps what is on
 * screen. reload() and refresh() keep the same identity across renders and
 * always start a new read, so a copy held from an earlier render still works.
 */
export function useLoad<T>(read: () => Promise<T>, deps: readonly unknown[], route: string) {
  const key = JSON.stringify(deps);
  const [run, setRun] = useState({ key, attempt: 0, refresh: false });
  const [result, setResult] = useState<{ key: string; state: Loaded<T> } | null>(null);
  const readRef = useRef(read);
  const keyRef = useRef(key);
  const reading = useRef(false);
  useEffect(() => {
    readRef.current = read;
    keyRef.current = key;
  });

  // A change of deps starts a fresh load; the render reads it as loading until it lands.
  const current = run.key === key ? run : { key, attempt: 0, refresh: false };
  const state: Loaded<T> = result && result.key === key ? result.state : LOADING;

  useEffect(() => {
    let cancelled = false;
    reading.current = true;
    // A refresh keeps what is on screen, so nobody waits for it.
    const ended = current.refresh ? null : measure.firstLoad();
    readRef.current().then(
      (data) => {
        if (!cancelled) setResult({ key: current.key, state: { status: "ready", data } });
      },
      (error: unknown) => {
        if (cancelled) return;
        const reference =
          error instanceof ReadError ? error.reference : logError("Screen read failed", error, { route });
        setResult((shown) =>
          current.refresh && shown?.key === current.key && shown.state.status === "ready"
            ? shown
            : { key: current.key, state: { status: "failed", reference } },
        );
      },
    ).finally(() => {
      ended?.();
      if (cancelled) return;
      reading.current = false;
      setRun((r) => (r.refresh ? { ...r, refresh: false } : r));
    });
    return () => {
      cancelled = true;
    };
    // The read runs again only for new deps or an explicit reload or refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.key, current.attempt]);

  // The next attempt comes from the latest run, not this render's: a focus callback keeps the
  // first render's copy, and an attempt number taken from it would stop changing after one use.
  const again = useCallback((refresh: boolean) => {
    const latest = keyRef.current;
    setRun((r) => ({ key: latest, attempt: r.key === latest ? r.attempt + 1 : 1, refresh }));
  }, []);
  const reload = useCallback(() => {
    setResult(null);
    again(false);
  }, [again]);
  const refresh = useCallback(() => again(true), [again]);

  return {
    state,
    refreshing: current.refresh,
    reload,
    refresh,
    /** Replaces the loaded value after a write, without a round trip. */
    // A write that finishes after the deps changed must not replace the new deps' result: no read
    // would run again to bring it back.
    setData: (data: T) =>
      setResult((shown) => (shown && shown.key !== key ? shown : { key, state: { status: "ready", data } })),
    /** Changes the loaded value in place, from what is on screen when it runs. */
    // A read already in flight may have started before the write committed; it would land after
    // and drop the change, so it is replaced by one that starts now.
    updateData: (change: (data: T) => T) => {
      setResult((shown) =>
        shown?.key === key && shown.state.status === "ready"
          ? { key, state: { status: "ready", data: change(shown.state.data) } }
          : shown,
      );
      if (reading.current) setRun((r) => (r.key === key ? { ...r, attempt: r.attempt + 1 } : r));
    },
  };
}
