import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { NoticeMessage } from "@/screens/groupSettings/Notice";
import { failureMessage } from "@/shared/errorCopy";

/**
 * Where a read of the settings sits among the others: reads are numbered as they start, so a
 * result can be told apart from one that started before a write committed, whenever it lands.
 */
export type ReadOrder = {
  /** The number of the read the settings on screen came from. */
  seq: number;
  /** The number of the latest read started so far. */
  started: () => number;
  /** Starts a new read. */
  again: () => void;
};

let readsStarted = 0;

/** One numbering for the whole app: settings kept from an earlier opening are then older than any read of this one. */
export const readOrder = {
  next: () => (readsStarted += 1),
  started: () => readsStarted,
};

/**
 * How a setting saves, as on the web: the moment its control changes. The control shows the new
 * value while the write runs and goes back to the saved one, with the web's message in an alert or
 * through `onRefused`, if the write is refused or matches no row.
 */

export function useSettingSave<T>(
  initial: T,
  { reads, write, saved, action, onNotice, onRefused = (message) => Alert.alert(message) }: {
    reads: ReadOrder;
    write: (next: T) => Promise<WriteResult>;
    saved: (next: T) => string;
    action: string;
    onNotice: (notice: NoticeMessage | null) => void;
    onRefused?: (message: string) => void;
  },
) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [taken, setTaken] = useState(reads.seq);
  // The latest read started when this control's last write succeeded; a read from then or before
  // may predate the write, whenever it lands, so it is never taken up.
  const [writeMark, setWriteMark] = useState(-1);
  if (!saving && reads.seq !== taken && reads.seq > writeMark) {
    setTaken(reads.seq);
    setValue(initial);
  }
  // State lags a second change made before the next render; the ref does not.
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function save(next: T): Promise<boolean> {
    if (Object.is(next, value)) return true;
    if (inFlight.current) return false;
    inFlight.current = true;
    const previous = value;
    setValue(next);
    setSaving(true);
    onNotice(null);
    const result = await write(next).catch((): WriteResult => ({ ok: false, message: failureMessage(action) }));
    inFlight.current = false;
    if (!mounted.current) return result.ok;
    setSaving(false);
    if (!result.ok) {
      // No mark: a read that lands now, or landed during the write, is taken up as it is.
      setValue(previous);
      onRefused(result.message);
      return false;
    }
    setWriteMark(reads.started());
    // A read that starts now comes after the write, and shows any change made since.
    reads.again();
    onNotice({ ok: true, message: saved(next) });
    return true;
  }

  return { value, saving, save };
}
