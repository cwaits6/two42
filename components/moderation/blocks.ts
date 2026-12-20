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
 * offered on a guess, and `failed` when the read didn't answer, with `retry`.
 * Each profile keeps its own answer and its own count of changes, so a change
 * still in flight for one never discards or overwrites another's read.
 * Blocking and unblocking refresh the page, so posts the block hides drop or
 * come back.
 */
export function useBlocked(profileId: string | null) {
  const router = useRouter();
  const [known, setKnown] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A read that started before a change to the same profile may answer with the state before it.
  const changes = useRef(new Map<string, number>());

  useEffect(() => {
    if (!profileId) return;
    let current = true;
    const startedAt = changes.current.get(profileId) ?? 0;
    const settle = (blocked: boolean | null) => {
      if (!current || startedAt !== (changes.current.get(profileId) ?? 0)) return;
      if (blocked === null) {
        setFailed(profileId);
      } else {
        setFailed((was) => (was === profileId ? null : was));
        setKnown((was) => ({ ...was, [profileId]: blocked }));
      }
    };
    fetch("/api/messages/blocks")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { blocked?: { profileId: string }[] } | null) =>
        settle(body?.blocked ? body.blocked.some((b) => b.profileId === profileId) : null),
      )
      .catch(() => settle(null));
    return () => {
      current = false;
    };
  }, [profileId, attempt]);

  const change = async (blocked: boolean) => {
    const id = profileId;
    if (!id || !(await setBlocked(id, blocked))) return false;
    changes.current.set(id, (changes.current.get(id) ?? 0) + 1);
    setKnown((was) => ({ ...was, [id]: blocked }));
    setFailed((was) => (was === id ? null : was));
    router.refresh();
    return true;
  };

  return {
    blocked: profileId && profileId in known ? known[profileId] : null,
    failed: profileId !== null && failed === profileId && !(profileId in known),
    retry: () => setAttempt((n) => n + 1),
    block: () => change(true),
    unblock: () => change(false),
  };
}
