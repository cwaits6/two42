import { useEffect, useRef, useState } from "react";

import type { WriteResult } from "@/data/backend";
import { GROUP_PERMISSIONS, type GroupPermission } from "@/data/groupPermissions";

import type { NoticeMessage } from "./Notice";

/**
 * The ticks a leader is changing for one person or one team, and the save that writes them. `held` is
 * what the latest read says they have; `source` is that read's own object, or null while there is none.
 */
export function usePermissionDraft({
  opened: openedWith,
  held,
  source,
  write,
  onSaved,
  onFailed,
}: {
  opened: readonly GroupPermission[];
  held: readonly GroupPermission[];
  source: object | null;
  write: (before: readonly GroupPermission[], after: ReadonlySet<GroupPermission>) => Promise<WriteResult>;
  onSaved: () => void;
  /** A write may have landed before the one that failed, so what is held is read again. */
  onFailed: (message: string) => void;
}) {
  const [ticks, setTicks] = useState<Set<GroupPermission>>(() => new Set(openedWith));
  // What the leader started from, so a save applies only their own changes to the latest grants
  // and keeps one another leader made after the editor opened.
  const [opened] = useState<ReadonlySet<GroupPermission>>(() => new Set(openedWith));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const busy = useRef(false);
  // Every permission a save has tried to change. A failed save may have landed some of its writes,
  // so a retry applies the ticks to these too, not only to what differs from the opened grants.
  const attempted = useRef<Set<GroupPermission>>(new Set());
  // After a failed save the grants on screen may be missing writes that landed, so Save waits for
  // a read that replaces them; saving against them could write nothing and report success.
  const [failedOn, setFailedOn] = useState<object | null>(null);
  const stale = failedOn !== null && failedOn === source;
  // The read on screen when a save fails, which a refresh during the save may have replaced.
  const latestSource = useRef(source);
  useEffect(() => {
    latestSource.current = source;
  });

  async function save() {
    if (!source || busy.current || stale) return;
    busy.current = true;
    setSaving(true);
    setNotice(null);
    const after = new Set(held);
    for (const permission of GROUP_PERMISSIONS) {
      if (ticks.has(permission) === opened.has(permission) && !attempted.current.has(permission)) continue;
      attempted.current.add(permission);
      if (ticks.has(permission)) after.add(permission);
      else after.delete(permission);
    }
    const result = await write(held, after).catch(() => ({
      ok: false as const,
      message: "Couldn't save the permissions. Reload the page and try again.",
    }));
    busy.current = false;
    setSaving(false);
    if (result.ok) {
      onSaved();
      return;
    }
    setNotice({ ok: false, message: result.message });
    setFailedOn(latestSource.current);
    onFailed(result.message);
  }

  return { ticks, setTicks, saving, stale, notice, save };
}
