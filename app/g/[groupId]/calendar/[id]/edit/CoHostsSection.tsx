"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CoHostsField } from "@/components/events/CoHostsField";
import { ADD_FAILED, REMOVE_FAILED, type CoHost, type HostPerson } from "@/lib/events/coHosts";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/client";

const UNIQUE_VIOLATION = "23505";

interface CoHostsSectionProps {
  groupId: string;
  /** The event itself, or the series: never one date of it. */
  eventId: string;
  makerId: string | null;
  /** Null when they couldn't be read. */
  coHosts: CoHost[] | null;
  onChange: (change: (held: CoHost[]) => CoHost[]) => void;
  /** Whether the viewer adds and removes co-hosts; a co-host only sees them. */
  canChange: boolean;
}

/** Adds and removes save at once, apart from the form around this. */
export function CoHostsSection({ groupId, eventId, makerId, coHosts, onChange, canChange }: CoHostsSectionProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const finish = (saved: boolean, failed: string, change: (held: CoHost[]) => CoHost[]) => {
    if (!saved) {
      toast.error(failed);
      return false;
    }
    onChange(change);
    router.refresh();
    return true;
  };

  const add = async (person: HostPerson) => {
    const { error } = await supabase
      .from("event_hosts")
      .insert({ event_id: eventId, group_id: groupId, profile_id: person.id });
    const saved = !error || error.code === UNIQUE_VIOLATION;
    if (!saved) {
      logError("Failed to add a co-host", error, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
    }
    return finish(saved, ADD_FAILED, (held) => [...held.filter((h) => h.id !== person.id), { id: person.id, person }]);
  };

  const remove = async (id: string) => {
    const { data, error } = await supabase
      .from("event_hosts")
      .delete()
      .eq("event_id", eventId)
      .eq("profile_id", id)
      .select("profile_id");
    const saved = !error && data.length > 0;
    if (!saved) {
      logError("Failed to remove a co-host", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
      // The remove may have landed and only its answer been lost.
      router.refresh();
    }
    return finish(saved, REMOVE_FAILED, (held) => held.filter((h) => h.id !== id));
  };

  return (
    <CoHostsField
      groupId={groupId}
      makerId={makerId}
      coHosts={coHosts}
      onAdd={add}
      onRemove={remove}
      canChange={canChange}
    />
  );
}
