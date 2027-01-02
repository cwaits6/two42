import { sheetRequest } from "@/ui/actionSheet.android";

import { askToRemove } from "./askToRemove.android";

jest.mock("@/ui/actionSheet", () => jest.requireActual("@/ui/actionSheet.android"));

it("asks in a sheet with the iPhone's words, the choice that removes in red and Cancel last", () => {
  askToRemove("Block Ava?", "They aren’t told.", "Block", jest.fn());
  expect(sheetRequest.get()!.options).toEqual({
    title: "Block Ava?",
    message: "They aren’t told.",
    options: ["Block", "Cancel"],
    destructiveButtonIndex: 0,
    cancelButtonIndex: 1,
  });
});

it.each([
  ["Back or a tap outside", undefined, 0],
  ["Cancel", 1, 0],
  ["the red choice", 0, 1],
])("goes ahead only on the red choice: %s", (_answer, index, times) => {
  const confirm = jest.fn();
  askToRemove("Block Ava?", undefined, "Block", confirm);
  sheetRequest.get()!.answer(index);
  expect(confirm).toHaveBeenCalledTimes(times);
  expect(sheetRequest.get()).toBeNull();
});
