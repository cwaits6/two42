import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";

import { linkAnswer, linkPeople, type LinkAnswer } from "@/shared/eventReplyLink";

/** What an emailed link asked an event's screen for. */
export type EventLink = {
  /** Tells one opened link from the next; 0 when no link asked for anything. */
  opened: number;
  /** The answer to save, for the member alone. */
  reply: LinkAnswer | null;
  /** Who the member is asked to answer for. */
  people: readonly string[];
  /** Takes it out of the screen's address. True the first time only, so an answer is saved once. */
  take: () => boolean;
};

export const NO_EVENT_LINK: EventLink = { opened: 0, reply: null, people: [], take: () => false };

export type EventLinkParams = { reply?: string; for?: string };

/** Holds what the link asked once its params are gone, since the event may still be loading then. */
export function useEventLink({ reply, for: people }: EventLinkParams): EventLink {
  const router = useRouter();
  const asking = reply || people ? `${reply ?? ""}|${people ?? ""}` : null;
  const [link, setLink] = useState({ asking: null as string | null, opened: 0, reply: null as LinkAnswer | null, people: [] as string[] });
  // Opening an event that is already open only changes its params.
  if (asking !== link.asking) {
    setLink(
      asking === null
        ? { ...link, asking }
        : { asking, opened: link.opened + 1, reply: linkAnswer(reply), people: linkPeople(people) },
    );
  }
  const taken = useRef(0);
  const { opened } = link;
  const take = useCallback(() => {
    if (taken.current >= opened) return false;
    taken.current = opened;
    router.setParams({ reply: undefined, for: undefined });
    return true;
  }, [opened, router]);
  return { opened, reply: link.reply, people: link.people, take };
}
