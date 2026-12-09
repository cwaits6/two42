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
  { write, saved, action, onNotice }: {
    write: (next: T) => Promise<WriteResult>;
    saved: (next: T) => string;
    action: string;
    onNotice: (notice: NoticeMessage | null) => void;
  },
) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  // The last read the control took up. A read landing mid-save waits: it may predate the write.
  const [base, setBase] = useState(initial);
  if (!saving && !Object.is(initial, base)) {
    setBase(initial);
    setValue(initial);
  }
  const latest = useRef(initial);
  useEffect(() => {
    latest.current = initial;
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
    const readBefore = base;
    setValue(next);
    setSaving(true);
    onNotice(null);
    const result = await write(next).catch((): WriteResult => ({ ok: false, message: failureMessage(action) }));
    inFlight.current = false;
    if (!mounted.current) return result.ok;
    // A read that arrived during the write is taken as seen, so it can't undo a save that landed after it.
    const arrived = latest.current;
    setBase(arrived);
    setSaving(false);
    if (!result.ok) {
      setValue(Object.is(arrived, readBefore) ? previous : arrived);
      Alert.alert(result.message);
      return false;
    }
    onNotice({ ok: true, message: saved(next) });
    return true;
  }

  return { value, saving, save };
}
