"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";

/** Blocks or unblocks a person, saying so in a toast when it fails. True once it is done. */
export async function setBlocked(profileId: string, blocked: boolean): Promise<boolean> {
  const action = blocked ? "block that person" : "unblock that person";
  try {
    const response = blocked
      ? await fetch("/api/messages/blocks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileId }),
        })
      : await fetch(`/api/messages/blocks/${profileId}`, { method: "DELETE" });
    if (!response.ok) {
      toast.error(failureMessage(action, response.status));
      return false;
    }
    return true;
  } catch {
    toast.error(failureMessage(action, "network"));
    return false;
  }
}

/**
 * Whether the viewer blocked this person: null until read, so Block isn't
 * offered on a guess. Blocking and unblocking refresh the page, so posts the
 * block hides drop or come back.
 */
export function useBlocked(profileId: string | null) {
  const router = useRouter();
  const [read, setRead] = useState<{ id: string; blocked: boolean } | null>(null);
  // A read that started before a change may answer with the state before it.
  const changes = useRef(0);

  useEffect(() => {
    if (!profileId) return;
    let current = true;
    const startedAt = changes.current;
    fetch("/api/messages/blocks")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { blocked?: { profileId: string }[] } | null) => {
        if (current && startedAt === changes.current && body?.blocked) {
          setRead({ id: profileId, blocked: body.blocked.some((b) => b.profileId === profileId) });
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [profileId]);

  const change = async (blocked: boolean) => {
    if (!profileId || !(await setBlocked(profileId, blocked))) return false;
    changes.current += 1;
    setRead({ id: profileId, blocked });
    router.refresh();
    return true;
  };

  return {
    blocked: read && read.id === profileId ? read.blocked : null,
    block: () => change(true),
    unblock: () => change(false),
  };
}
