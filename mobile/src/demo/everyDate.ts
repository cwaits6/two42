import type { WriteResult } from "@/data/backend";
import type { EveryDateRead, EveryDateResult } from "@/data/everyDate";
import type { AnswerForm } from "@/data/eventDetails";
import type { Event, ReplySummary, RsvpStatus, Viewer } from "@/data/types";
import { asksSomething } from "@/shared/answerDetails";
import type { EveryDateStatus, RefusedDate } from "@/shared/everyDate";
import { askedCounts, countErrors, NO_COUNTS, settledCounts, type AnswerCounts } from "@/shared/headCounts";

import type { DemoEventAnswers } from "./eventAnswers";

/** What the demo's list of events and one-date answers give and do. */
export type EveryDateWorld = {
  answers: DemoEventAnswers;
  /** The dates of a repeating event that have not ended, a year ahead, moved ones included. */
  openDates: (event: Event) => Event[];
  /** The id a date's replies are saved under. */
  dateId: (date: Event) => string;
  /** Saves one date's answer as the event's page does. */
  save: (viewer: Viewer, date: Event, ids: readonly string[], status: RsvpStatus | null, counts?: AnswerCounts) => Promise<WriteResult>;
  spotsLeft: (event: Event, date: string) => number;
  /** The household a person answers with, or they themselves. */
  holderOf: (id: string) => string;
  isKid: (id: string) => boolean;
  nameOf: (id: string) => string | null;
};

/** Answers for every date, which fill each open date as the database does and show there until the date gets its own. */
export function createDemoEveryDate(world: EveryDateWorld) {
  const { answers, holderOf } = world;
  const statuses = new Map<string, Map<string, EveryDateStatus>>();
  const counts = new Map<string, AnswerCounts>();
  const filled = new Set<string>();
  const heldFor = (eventId: string) => statuses.get(eventId) ?? new Map<string, EveryDateStatus>();
  /** Where what was said for every date is kept, beside what was said for each. */
  const everyId = (eventId: string) => `${eventId}:every`;
  const countsId = (eventId: string, holder: string) => `${eventId}|${holder}`;
  const fillId = (id: string, date: string) => `${id}|${date}`;
  const household = (eventId: string, holder: string) => [...heldFor(eventId)].filter(([id]) => holderOf(id) === holder);
  const goingOf = (eventId: string, holder: string) => household(eventId, holder).flatMap(([id, status]) => (status === "yes" ? [id] : []));

  /** Clears or lowers what a household said for every date, once its answers have changed. */
  const settle = (eventId: string, holder: string, cleared: readonly string[]) => {
    const going = goingOf(eventId, holder);
    answers.settle(everyId(eventId), cleared, {
      ids: [...household(eventId, holder).map(([id]) => id), ...cleared],
      holder,
      answered: going.length > 0,
      going: going.length > 0,
    });
    const held = counts.get(countsId(eventId, holder));
    if (!held) return;
    if (going.length === 0) counts.delete(countsId(eventId, holder));
    else counts.set(countsId(eventId, holder), settledCounts(held, going.length, going.filter(world.isKid).length));
  };

  return {
    isFilled: (id: string, date: string) => filled.has(fillId(id, date)),
    /** A date's own answer was saved for `id`. */
    ownAnswer: (id: string, date: string) => filled.delete(fillId(id, date)),

    async set(
      viewer: Viewer,
      event: Event,
      ids: readonly string[],
      status: EveryDateStatus | null,
      form?: AnswerForm,
    ): Promise<EveryDateResult> {
      const holder = holderOf(viewer.userId);
      const stored = counts.get(countsId(event.id, holder)) ?? NO_COUNTS;
      const next = form?.counts ? { ...stored, ...askedCounts(form.counts, event) } : stored;
      if (status === "yes" && form) {
        const going = new Set([...goingOf(event.id, holder), ...ids]);
        const wrong = countErrors(next, stored, event, [...going].filter(world.isKid).length);
        const refused =
          wrong.others ??
          wrong.childcare ??
          answers.refusal(everyId(event.id), event.id, viewer.userId, form, next.others_adults + next.others_kids);
        if (refused) return { ok: false, message: refused };
      }
      const held = new Map(heldFor(event.id));
      for (const id of ids) {
        if (status) held.set(id, status);
        else held.delete(id);
      }
      statuses.set(event.id, held);
      if (status === "yes" && form) {
        counts.set(countsId(event.id, holder), next);
        answers.save(everyId(event.id), viewer.userId, holder, event.ask_food_needs, form);
      }
      settle(event.id, holder, status === "yes" ? [] : ids);

      const refused: RefusedDate[] = [];
      for (const date of world.openDates(event)) {
        const on = world.dateId(date);
        const chosen = status ? ids : ids.filter((id) => filled.has(fillId(id, on)));
        if (chosen.length === 0) continue;
        const saved = await world.save(viewer, date, chosen, status, status === "yes" && form?.counts ? next : undefined);
        if (!saved.ok) {
          // The household keeps what it had there, and only the people are added.
          await world.save(viewer, date, chosen, status);
          refused.push({ occurrence_date: on.split(":")[1], starts_at: date.start_time, spots_left: world.spotsLeft(event, on) });
        }
        if (!status) continue;
        for (const id of chosen) filled.add(fillId(id, on));
        if (status === "yes" && form) answers.copy(everyId(event.id), on, { ids: chosen, writer: viewer.userId, holder, others: saved.ok });
      }
      return { ok: true, refused };
    },

    /** After `ids` cleared their own answer to a date: it goes back to the one for every date. */
    async fallBack(viewer: Viewer, event: Event, date: Event, ids: readonly string[]) {
      const holder = holderOf(viewer.userId);
      const held = heldFor(event.id);
      const on = world.dateId(date);
      for (const status of ["yes", "no"] as const) {
        const back = ids.filter((id) => held.get(id) === status);
        if (back.length === 0) continue;
        const brought = status === "yes" ? counts.get(countsId(event.id, holder)) : undefined;
        const saved = await world.save(viewer, date, back, status, brought);
        if (!saved.ok) await world.save(viewer, date, back, status);
        for (const id of back) filled.add(fillId(id, on));
        if (status === "yes") answers.copy(everyId(event.id), on, { ids: back, writer: viewer.userId, holder, others: saved.ok });
      }
    },

    read(viewer: Viewer, events: readonly Event[]): EveryDateRead {
      const holder = holderOf(viewer.userId);
      const repeating = events.filter((e) => e.recurrence_frequency && e.is_rsvp_enabled);
      return {
        answers: repeating.flatMap((e) =>
          household(e.id, holder).map(([profile_id, status]) => ({ event_id: e.id, profile_id, first_name: world.nameOf(profile_id), status })),
        ),
        repeatingIds: repeating.map((e) => e.id),
        askingIds: repeating
          .filter((e) => asksSomething(e, { questions: answers.asked(e.id), foodNeeds: e.ask_food_needs }))
          .map((e) => e.id),
      };
    },

    saved(viewer: Viewer, event: Event, supperNote: string | null): NonNullable<ReplySummary["everyDate"]> {
      const holder = holderOf(viewer.userId);
      const details = answers.ownDetails(everyId(event.id), viewer.userId, holder);
      return {
        statuses: Object.fromEntries(household(event.id, holder)),
        counts: counts.get(countsId(event.id, holder)) ?? NO_COUNTS,
        details,
        prefill: event.ask_food_needs && details.foodNeeds === null ? supperNote : null,
      };
    },

    /** The person's account was deleted; `holder` is the household they were in. */
    remove(id: string, holder: string) {
      for (const [eventId, held] of statuses) if (held.delete(id)) settle(eventId, holder, [id]);
    },
  };
}
