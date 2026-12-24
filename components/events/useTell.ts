"use client";

import { useEffect, useRef, useState } from "react";
import { noteTooLong, TELL_START, type Tell, type TellCheck, type TellChoice, type TellQuestion } from "@/lib/events/tell";
import { checkTell } from "@/lib/events/tellActions";
import { createClient } from "@/lib/supabase/client";

export interface Telling {
  /** Null until it is known whether anyone could be told. */
  check: TellCheck | null;
  choice: TellChoice;
  setChoice: (choice: TellChoice) => void;
  /** The open question has sent its note; a retry can't change it. */
  isSent: boolean;
  /** Whether the action has to wait: for the check, or for a shorter note. */
  isHeld: boolean;
  /** What to send with the action; null does it and tells nobody. Call it as the action starts. */
  tell: () => Tell | null;
}

/**
 * The choice to tell people inside a question a host is asked. Null while no question is open; the choice
 * starts on each time one opens, and carries over when the open question changes to another.
 */
export function useTell(question: TellQuestion | null): Telling {
  const key = question && JSON.stringify(question);
  const [held, setHeld] = useState<{ key: string; check: TellCheck } | null>(null);
  const [choice, setChoice] = useState(TELL_START);
  const [isOpen, setIsOpen] = useState(false);
  const [sentKey, setSentKey] = useState<string | null>(null);
  const requestId = useRef("");
  if (isOpen !== (key !== null)) {
    setIsOpen(key !== null);
    // Kept while the dialog closes.
    if (key !== null) setChoice(TELL_START);
  }

  useEffect(() => {
    if (!key) return;
    let current = true;
    requestId.current = crypto.randomUUID();
    void checkTell(createClient(), JSON.parse(key) as TellQuestion).then((check) => {
      if (current) setHeld({ key, check });
    });
    return () => {
      current = false;
      setHeld(null);
      setSentKey(null);
    };
  }, [key]);

  const check = held && held.key === key ? held.check : null;
  const tells = check === "ask" && choice.isOn;
  return {
    check,
    choice,
    setChoice,
    isSent: sentKey !== null && sentKey === key,
    isHeld: check === null || (tells && noteTooLong(choice)),
    tell: () => {
      if (!tells) return null;
      setSentKey(key);
      return { note: choice.note.trim() || null, requestId: requestId.current };
    },
  };
}
