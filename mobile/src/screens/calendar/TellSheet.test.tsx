import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useEffect } from "react";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import type { TellCheck } from "@/shared/tell";

import { useTellSheet, type TellStep } from "./TellSheet";

let mockIds = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `id-${++mockIds}` }));
jest.mock("@/services", () => ({ backend: { checkTell: jest.fn() } }));

const checkTell = jest.mocked(backend.checkTell);
const viewer = { userId: "u1" } as Viewer;
const run = jest.fn<ReturnType<TellStep["run"]>, Parameters<TellStep["run"]>>();
const step: TellStep = {
  title: "Cancel this event?",
  question: { action: "cancel", eventId: "e1" },
  confirm: "Cancel event",
  running: "Cancelling…",
  destructive: true,
  keep: "Keep event",
  run,
};

function Asker({ asked }: { asked: TellStep }) {
  const { ask, sheet } = useTellSheet(viewer);
  useEffect(() => {
    ask(asked);
    // Asked once, as a tap does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return sheet;
}
const show = async (asked = step) => {
  await render(<Asker asked={asked} />);
  await act(async () => {});
};
const confirm = async () => {
  await fireEvent.press(screen.getByTestId("tell-confirm"));
  await act(async () => {});
};

beforeEach(() => {
  jest.clearAllMocks();
  checkTell.mockResolvedValue("ask");
  run.mockResolvedValue({ after: () => {} });
});

it("offers the choice switched on, with the help for each side of it", async () => {
  await show();
  expect(screen.getByText("Tell people who are going, maybe or on the waiting list")).toBeTruthy();
  expect(screen.getByText("They get a notification, or an email if we can’t reach their phone.")).toBeTruthy();
  await fireEvent(screen.getByTestId("tell-switch"), "valueChange", false);
  expect(screen.getByText("Nobody is told.")).toBeTruthy();
  expect(screen.queryByTestId("tell-note")).toBeNull();
  await confirm();
  expect(run).toHaveBeenCalledWith(null);
});

it.each<[TellCheck, boolean]>([
  ["nobody", true],
  ["none", false],
])("has no choice when the check says %s, and tells nobody", async (check, says) => {
  checkTell.mockResolvedValue(check);
  await show();
  expect(screen.queryByTestId("tell-switch")).toBeNull();
  expect(!!screen.queryByText("Nobody else is going, maybe or on the waiting list, so nobody is told.")).toBe(says);
  await confirm();
  expect(run).toHaveBeenCalledWith(null);
});

it("waits for the check before it can be confirmed", async () => {
  let answer: (check: TellCheck) => void = () => {};
  checkTell.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await show();
  await confirm();
  expect(run).not.toHaveBeenCalled();
  await act(async () => answer("ask"));
  await confirm();
  expect(run).toHaveBeenCalledTimes(1);
});

it("holds a note over 500 characters back until it is shorter or nobody is told", async () => {
  await show();
  const type = (note: string) => fireEvent.changeText(screen.getByTestId("tell-note"), note);
  await type("a".repeat(501));
  expect(screen.getByText("Keep the note to 500 characters or fewer.")).toBeTruthy();
  await confirm();
  expect(run).not.toHaveBeenCalled();
  await type(` ${"🎉".repeat(500)} `);
  await confirm();
  expect(run).toHaveBeenCalledWith({ note: "🎉".repeat(500), requestId: expect.any(String) });
});

it("keeps the note as sent after a failure, since the try may have saved it", async () => {
  run.mockResolvedValue({ failure: "Couldn't cancel. Try again." });
  await show();
  await fireEvent.changeText(screen.getByTestId("tell-note"), "Sorry!");
  await confirm();
  expect(screen.getByTestId("tell-note").props.editable).toBe(false);
  await confirm();
  const [first, second] = run.mock.calls.map(([tell]) => tell);
  expect(second).toEqual(first);
});

it("runs a double tap once, and can't be closed while it runs", async () => {
  let end: (ending: { after: () => void }) => void = () => {};
  run.mockReturnValue(new Promise((resolve) => (end = resolve)));
  await show();
  const button = screen.getByTestId("tell-confirm");
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Cancelling…")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Close"));
  expect(screen.getByTestId("tell-sheet")).toBeTruthy();
  await act(async () => end({ after: () => {} }));
  expect(screen.queryByTestId("tell-sheet")).toBeNull();
});

it("keeps the note and gives a new id when it leads to another question, whose own dates decide the choice", async () => {
  const every = { ...step, title: "Delete every date?", question: { action: "delete" as const, eventId: "e1" }, confirm: "Delete all dates" };
  run.mockResolvedValue({ failure: "Couldn't delete this date. Try again." });
  await show({ ...step, question: { action: "delete", eventId: "e1", date: "2027-01-10" }, other: { label: "All dates", step: every } });
  await fireEvent.changeText(screen.getByTestId("tell-note"), "Sorry!");
  await confirm();
  expect(screen.getByTestId("tell-failure")).toHaveTextContent("Couldn't delete this date. Try again.");
  await fireEvent.press(screen.getByTestId("tell-other"));
  await act(async () => {});
  expect(screen.queryByTestId("tell-failure")).toBeNull();
  expect(checkTell).toHaveBeenLastCalledWith(viewer, every.question);
  expect(screen.getByTestId("tell-note").props.value).toBe("Sorry!");
  await confirm();
  const [first, second] = run.mock.calls.map(([tell]) => tell!.requestId);
  expect(first).not.toBe(second);
});
