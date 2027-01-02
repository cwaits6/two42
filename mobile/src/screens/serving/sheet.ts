import type { ServingWriteResult } from "@/data/servingBackend";
import { createStore } from "@/shared/store";

/** What the team page hands the sheet it opens, which reads the rest itself: who is on a date may have changed since. */
export type SheetRequest = {
  kind: "signUp" | "change";
  teamId: string;
  /** "YYYY-MM-DD" */
  date: string;
};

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
