"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { memberDatesByPerson, type MemberDates, type MemberDatesRow } from "@/lib/directory/memberSince";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";

const NONE: Record<string, MemberDates> = {};

export type GroupDatesStatus = "loading" | "ready" | "failed";

/**
 * Member since, and for a leader Joined two42, of each person in one group.
 * Empty unless the directory shows that one group, and when the read fails:
 * an entry then shows no dates, as it does for someone who has none. A form
 * that edits a date reads `status` first, so a date still on its way, or one
 * that could not be read, is never taken for no date.
 */
export function useGroupDates(groupId: string | null): {
  dates: Record<string, MemberDates>;
  status: GroupDatesStatus;
  reload: () => void;
} {
  const supabase = useMemo(() => createClient(), []);
  const [loaded, setLoaded] = useState<{
    groupId: string;
    generation: number;
    failed: boolean;
    dates: Record<string, MemberDates>;
  } | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (!groupId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await fetchAll((from, to) =>
        supabase.rpc("group_member_dates", { _group_id: groupId }).order("profile_id").range(from, to),
      );
      if (cancelled) return;
      if (error) {
        logError("group dates load error", error, { step: "group_member_dates" });
        setLoaded({ groupId, generation, failed: true, dates: NONE });
        return;
      }
      setLoaded({ groupId, generation, failed: false, dates: memberDatesByPerson((data ?? []) as MemberDatesRow[]) });
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, groupId, generation]);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);
  // Another group's dates never show while this group's are on their way.
  const current = groupId && loaded?.groupId === groupId ? loaded : null;
  const status: GroupDatesStatus =
    !current || current.generation !== generation ? "loading" : current.failed ? "failed" : "ready";
  return { dates: current?.dates ?? NONE, status, reload };
}
