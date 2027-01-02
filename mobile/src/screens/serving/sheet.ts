import type { ServingWriteResult } from "@/data/servingBackend";
import { createStore } from "@/shared/store";

type Common = {
  teamId: string;
  /** "YYYY-MM-DD" */
  date: string;
  today: string;
  userId: string;
};

/** What the team page hands the sheet it opens: names never go in a route's parameters. */
export type SheetRequest =
  | (Common & { kind: "signUp"; spouse: { id: string; name: string } | null; extraDates: string[] })
  | (Common & { kind: "change"; signupId: string; spouse: { id: string; name: string }; attendeeIds: string[] });

export const sheetRequest = createStore<SheetRequest | null>(null);

/** What the team page hands Who's serving?: the open date to fill, or the filled one to change. */
export type AssignRequest = {
  teamId: string;
  teamName: string;
  /** "YYYY-MM-DD" */
  date: string;
  today: string;
  /** The date's sign-up when changing who is on it. */
  signupId?: string;
  /** Who is on the date already. */
  currentIds: string[];
};

export const assignRequest = createStore<AssignRequest | null>(null);

/** What the sheet's request ended with, for the page of the team that opened it to show and reload on. */
export const sheetOutcome = createStore<{ teamId: string; result: ServingWriteResult } | null>(null);
