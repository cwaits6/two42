import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { NoticeMessage } from "@/screens/groupSettings/Notice";
import { failureMessage } from "@/shared/errorCopy";

/**
 * How every church setting saves, as on the web: the moment its control changes. The control shows
 * the new value while the write runs and goes back to the saved one, with the web's message in an
 * alert, if the write is refused or matches no row.
 */
export function useSettingSave<T>(
  initial: T,
  { read, onStale, write, saved, action, onNotice }: {
    /** The read `initial` came from; a new one is taken up even when its value matches. */
    read: object;
    /** Reads the settings again, for a read that overlapped a write and may predate it. */
    onStale: () => void;
    write: (next: T) => Promise<WriteResult>;
    saved: (next: T) => string;
    action: string;
    onNotice: (notice: NoticeMessage | null) => void;
  },
) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  // The read the control last took up. One landing mid-save waits for the save to settle.
  const [seen, setSeen] = useState(read);
  if (!saving && seen !== read) {
    setSeen(read);
    setValue(initial);
  }
  const latest = useRef({ read, initial });
  useEffect(() => {
    latest.current = { read, initial };
  });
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
    const readBefore = seen;
    setValue(next);
    setSaving(true);
    onNotice(null);
    const result = await write(next).catch((): WriteResult => ({ ok: false, message: failureMessage(action) }));
    inFlight.current = false;
    if (!mounted.current) return result.ok;
    const arrived = latest.current;
    const overlapped = arrived.read !== readBefore;
    // A read taken during the write may hold the value before it or a change made after it, so
    // the control keeps its own value and asks for a read that comes after both.
    setSeen(arrived.read);
    setSaving(false);
    if (overlapped) onStale();
    if (!result.ok) {
      setValue(overlapped ? arrived.initial : previous);
      Alert.alert(result.message);
      return false;
    }
    onNotice({ ok: true, message: saved(next) });
    return true;
  }

  return { value, saving, save };
}
