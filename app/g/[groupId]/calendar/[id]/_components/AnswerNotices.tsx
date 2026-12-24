"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import {
  ANSWER_CHOICES,
  ANSWER_NOTICES_EVERY_DATE,
  ANSWER_NOTICES_FAILED,
  ANSWER_NOTICES_HEADING,
  ANSWER_NOTICES_HELP,
  reachLine,
  SETTINGS_LINK,
  type AnswerChoice,
  type AnswerNoticesState,
} from "@/lib/events/answerNotices";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/client";

/** A host's own choice of when they hear about answers. `eventId` may be any date's. */
export function AnswerNotices({ eventId, initial }: { eventId: string; initial: AnswerNoticesState }) {
  const router = useRouter();
  const [choice, setChoice] = useState(initial.choice);
  const [failed, setFailed] = useState(false);
  const saved = useRef(initial.choice);
  const picked = useRef(initial.choice);
  // One at a time, so the last choice tapped is the last one saved.
  const saves = useRef(Promise.resolve());
  // The newest save asked for, and how many have not settled.
  const latest = useRef(0);
  const pending = useRef(0);

  // A refresh can bring a choice made elsewhere; one still saving here wins.
  useEffect(() => {
    if (pending.current > 0) return;
    saved.current = initial.choice;
    picked.current = initial.choice;
    setChoice(initial.choice);
  }, [initial.choice]);

  const save = async (next: AnswerChoice, turn: number) => {
    const { error } = await createClient()
      .rpc("event_answer_choice_set", { _event_id: eventId, _choice: next })
      .then((result) => result, (error: unknown) => ({ error }));
    pending.current -= 1;
    if (!error) {
      saved.current = next;
      // Another date of the event kept from before would still show the old choice.
      router.refresh();
      return;
    }
    logError("Failed to save when a host is told about answers", error, { ids: { event: eventId } });
    if (turn !== latest.current) return;
    picked.current = saved.current;
    setChoice(saved.current);
    setFailed(true);
  };

  const pick = (next: AnswerChoice) => {
    if (next === picked.current) return;
    picked.current = next;
    setChoice(next);
    setFailed(false);
    pending.current += 1;
    const turn = ++latest.current;
    saves.current = saves.current.then(() => save(next, turn));
  };

  const [before, after] = reachLine(initial);
  return (
    <section
      aria-labelledby="answer-notices"
      className="@container rounded-2xl border border-border bg-card p-6 font-sans text-base text-foreground"
    >
      <h2 id="answer-notices" className="mb-4 font-serif text-xl font-medium tracking-tight">
        {ANSWER_NOTICES_HEADING}
      </h2>
      <Segmented
        label={ANSWER_NOTICES_HEADING}
        options={ANSWER_CHOICES}
        value={choice}
        onChange={pick}
        className="flex flex-col flex-nowrap *:min-h-12 @sm:flex-row @sm:*:flex-1"
      />
      <div role="alert">
        {failed && <p className="mt-3 font-semibold text-destructive">{ANSWER_NOTICES_FAILED}</p>}
      </div>
      {choice !== "off" && (
        <p className="mt-3">
          {before}
          {after && (
            <>
              <Link
                href="/settings#event-notices"
                className="font-semibold text-brand-primary-text underline underline-offset-4 hover:text-foreground"
              >
                {SETTINGS_LINK}
              </Link>
              {after}
            </>
          )}
        </p>
      )}
      <p className="mt-3 text-muted-foreground">
        {ANSWER_NOTICES_HELP}
        {initial.repeats && ` ${ANSWER_NOTICES_EVERY_DATE}`}
      </p>
    </section>
  );
}
