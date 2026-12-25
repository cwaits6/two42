"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { memberDatesByPerson, type MemberDates, type MemberDatesRow } from "@/lib/directory/memberSince";
import { logError } from "@/lib/log";

const NONE: Record<string, MemberDates> = {};

/**
 * Member since, and for a leader Joined two42, of each person in one group.
 * Empty unless the directory shows that one group, and when the read fails:
 * an entry then shows no dates, as it does for someone who has none.
 */
export function useGroupDates(groupId: string | null): {
  dates: Record<string, MemberDates>;
  reload: () => void;
} {
  const supabase = useMemo(() => createClient(), []);
  const [loaded, setLoaded] = useState<{ groupId: string; dates: Record<string, MemberDates> } | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (!groupId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.rpc("group_member_dates", { _group_id: groupId });
      if (cancelled) return;
      if (error) {
        logError("group dates load error", error, { step: "group_member_dates" });
        setLoaded({ groupId, dates: NONE });
        return;
      }
      setLoaded({ groupId, dates: memberDatesByPerson((data ?? []) as MemberDatesRow[]) });
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, groupId, generation]);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);
  // Another group's dates never show while this group's are on their way.
  const dates = groupId && loaded?.groupId === groupId ? loaded.dates : NONE;
  return { dates, reload };
}
