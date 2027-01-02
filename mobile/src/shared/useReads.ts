import { useCallback, useEffect, useRef, useState } from "react";

import { ReadError } from "@/data/backend";
import { logError } from "@/log";

import { measure } from "./measure";
import { pageMemory } from "./pageMemory";
import { sameData } from "./sameData";
import { keepNamedParts } from "./unreadParts";

export type Loaded<T> =
  | { status: "loading" }
  | { status: "failed"; reference: string }
  | { status: "ready"; data: T };

/**
 * How a read is kept between openings: under what name, and what of the shown data outlives a part that failed.
 * `merge` gets the new data with the parts it named in `unreadParts` kept already, and `answer` as it was read.
 */
export type Keep<T> = { name: string; merge?: (shown: T, next: T, answer: T) => T; eachRead?: boolean; keepNone?: boolean };

type Shown<T> = {
  key: string;
  state: Loaded<T>;
  /** False while the state is only what an earlier opening left. */
  confirmed: boolean;
  /** The reference of a background read that failed over this data. */
  stale: string | null;
  /** The memory's generation when this was read. */
  readIn: number;
};

const LOADING = { status: "loading" } as const;

/**
 * An answer of nothing isn't kept, unless the read says so: what was missing may be there at the next
 * opening, which says so only once it has read.
 */
function hold(memoryKey: string | null, data: unknown, readIn: number, keepNone = false): void {
  if (memoryKey === null) return;
  if (data === null && !keepNone) pageMemory.remove(memoryKey);
  else pageMemory.set(memoryKey, data, readIn);
}

function remembered<T>(memoryKey: string | null, key: string): Shown<T> | null {
  const copy = memoryKey === null ? null : pageMemory.get<T>(memoryKey);
  return copy && { key, state: { status: "ready", data: copy.data }, confirmed: false, stale: null, readIn: pageMemory.generation() };
}

/**
 * The reading behind useLoad and useKeptLoad, which say when to use each. Without `keep` nothing
 * outlives the page: a form reads its values every time it opens.
 */
export function useReads<T>(read: () => Promise<T>, deps: readonly unknown[], route: string, keep: Keep<T> | null) {
  const key = JSON.stringify(deps);
  const memoryKey = keep ? `${keep.name} ${key}` : null;
  const [run, setRun] = useState({ key, attempt: 0, refresh: false });
  // The memory is read here and where the deps change, never in plain render: the compiler would cache the answer.
  const [result, setResult] = useState<Shown<T> | null>(() => remembered(memoryKey, key));
  const [takenFor, setTakenFor] = useState(key);
  if (takenFor !== key) {
    setTakenFor(key);
    setResult(remembered(memoryKey, key));
  }

  const shown = result && result.key === key ? result : null;
  const state: Loaded<T> = shown ? shown.state : LOADING;
  // A change of deps starts a fresh load; the render reads it as loading until it lands.
  const current = run.key === key ? run : { key, attempt: 0, refresh: false };

  const latest = useRef(result);
  const now = useRef({ read, keep, key, memoryKey });
  const reading = useRef(false);
  const readIn = useRef(0);
  // Whoever waits on readNow(): queued until a read starts, so a read already on its way can't answer them.
  const queued = useRef<((landed: boolean) => void)[]>([]);
  useEffect(() => {
    if (now.current.key !== key) latest.current = result;
    now.current = { read, keep, key, memoryKey };
  });

  const put = useCallback((next: Shown<T> | null) => {
    latest.current = next;
    setResult(next);
  }, []);

  useEffect(() => {
    let settled = false;
    let cancelled = false;
    // Emptied and refilled in place, so this is the one list throughout.
    const queue = queued.current;
    const waiting = queue.splice(0);
    const startedIn = pageMemory.generation();
    const { read: start, keep: kept, memoryKey: heldAs } = now.current;
    reading.current = true;
    readIn.current = startedIn;
    const readyNow = () => {
      const on = latest.current;
      return on?.key === current.key && on.state.status === "ready" ? { on, data: on.state.data } : null;
    };
    const finish = (landed: boolean) => {
      settled = true;
      reading.current = false;
      setRun((r) => (r.refresh ? { ...r, refresh: false } : r));
      for (const answer of waiting) answer(landed);
    };
    const finishFirst = readyNow() ? null : measure.firstLoad();
    start().then(
      (answer) => {
        if (cancelled) return;
        const before = readyNow();
        // Nothing is carried over a clear, such as a block: the shown part may be what the person may no longer see.
        const whole = kept && before && before.on.readIn === startedIn ? keepNamedParts(before.data, answer) : answer;
        const merged = kept?.merge && before && before.on.readIn === startedIn ? kept.merge(before.data, whole, answer) : whole;
        // The same data keeps its identity, so nothing on the page is drawn again.
        const data = kept && !kept.eachRead && before && sameData(before.data, merged) ? before.data : merged;
        if (startedIn === pageMemory.generation()) hold(heldAs, data, startedIn, kept?.keepNone);
        if (!before || before.data !== data || !before.on.confirmed || before.on.stale !== null) {
          put({ key: current.key, state: { status: "ready", data }, confirmed: true, stale: null, readIn: startedIn });
        }
        finish(true);
      },
      (error: unknown) => {
        if (cancelled) return;
        const reference = error instanceof ReadError ? error.reference : logError("Screen read failed", error, { route });
        const refused = error instanceof ReadError && error.refused;
        const before = readyNow();
        if (kept && refused && heldAs !== null) pageMemory.remove(heldAs);
        if (before && (kept ? !refused : current.refresh)) {
          if (kept) put({ ...before.on, stale: reference });
        } else {
          put({ key: current.key, state: { status: "failed", reference }, confirmed: false, stale: null, readIn: startedIn });
        }
        finish(false);
      },
    ).finally(() => finishFirst?.());
    return () => {
      cancelled = true;
      finishFirst?.();
      // The read that replaces this one answers them.
      if (!settled) queue.unshift(...waiting);
    };
    // The read runs again only for new deps or an explicit reload or refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.key, current.attempt]);

  // Leaving answers whoever still waits.
  useEffect(() => {
    const queue = queued.current;
    return () => {
      for (const answer of queue.splice(0)) answer(false);
    };
  }, []);

  // The next attempt comes from the latest run, not this render's: a focus callback keeps the
  // first render's copy, and an attempt number taken from it would stop changing after one use.
  const again = useCallback((how: "fresh" | "pulled" | "quiet") => {
    const wanted = now.current.key;
    setRun((r) => ({
      key: wanted,
      attempt: r.key === wanted ? r.attempt + 1 : 1,
      // A pull keeps its spinner when a quiet read takes over from it.
      refresh: how === "pulled" || (how === "quiet" && r.key === wanted && r.refresh),
    }));
  }, []);
  const reload = useCallback(() => {
    if (now.current.memoryKey !== null) pageMemory.remove(now.current.memoryKey);
    put(null);
    again("fresh");
  }, [again, put]);
  const refresh = useCallback(() => again("pulled"), [again]);
  const reread = useCallback(() => again("quiet"), [again]);
  const readNow = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        queued.current.push(resolve);
        const on = latest.current;
        if (on && on.stale !== null) put({ ...on, stale: null });
        again("quiet");
      }),
    [again, put],
  );

  return {
    state,
    refreshing: current.refresh,
    confirmed: !!shown?.confirmed,
    stale: shown?.stale ?? null,
    reload,
    refresh,
    reread,
    readNow,
    /** Replaces the loaded value after a write, without a round trip. */
    // A write that finishes after the deps changed must not replace the new deps' result: no read
    // would run again to bring it back.
    setData: (data: T) => {
      if (readIn.current === pageMemory.generation()) hold(memoryKey, data, readIn.current, keep?.keepNone);
      const on = latest.current;
      if (on && on.key !== key) return;
      put({ key, state: { status: "ready", data }, confirmed: on?.confirmed ?? false, stale: on?.stale ?? null, readIn: readIn.current });
    },
    /** Changes the loaded value in place, from what is on screen when it runs. */
    // A read already in flight may have started before the write committed; it would land after
    // and drop the change, so it is replaced by one that starts now.
    updateData: (change: (data: T) => T) => {
      const on = latest.current;
      const before = on?.key === key && on.state.status === "ready" ? { data: on.state.data } : null;
      const copy = memoryKey === null ? null : pageMemory.get<T>(memoryKey);
      const changed = before ? { data: change(before.data) } : null;
      // A write can finish after its page has gone and another opening has read again, so memory changes its own copy.
      if (copy && readIn.current === pageMemory.generation()) {
        hold(memoryKey, before && changed && copy.data === before.data ? changed.data : change(copy.data), readIn.current, keep?.keepNone);
      }
      if (on && changed) put({ ...on, state: { status: "ready", data: changed.data } });
      if (reading.current) setRun((r) => (r.key === key ? { ...r, attempt: r.attempt + 1 } : r));
    },
  };
}
