import { useRef, useState } from "react";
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
  // State lags a second change made before the next render; the ref does not.
  const inFlight = useRef(false);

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
    setSaving(false);
    if (!result.ok) {
      setValue(previous);
      Alert.alert(result.message);
      return false;
    }
    onNotice({ ok: true, message: saved(next) });
    return true;
  }

  return { value, saving, save };
}
