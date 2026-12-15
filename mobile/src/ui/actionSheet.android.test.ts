import { Alert, type AlertButton } from "react-native";

import { sheetPages, showActionSheet } from "./actionSheet.android";

describe("sheetPages", () => {
  it("fits a short sheet in one alert, with its Cancel", () => {
    expect(sheetPages(3, 2)).toEqual([{ choices: [0, 1], more: false, cancel: true }]);
    expect(sheetPages(3, undefined)).toEqual([{ choices: [0, 1, 2], more: false, cancel: false }]);
  });

  it("spreads a long sheet over alerts of three buttons, keeping every choice once", () => {
    expect(sheetPages(6, 5)).toEqual([
      { choices: [0, 1], more: true, cancel: false },
      { choices: [2, 3], more: true, cancel: false },
      { choices: [4], more: false, cancel: true },
    ]);
    for (let count = 1; count <= 12; count += 1) {
      for (const cancel of [undefined, 0, count - 1]) {
        const pages = sheetPages(count, cancel);
        const shown = pages.flatMap((page) => page.choices);
        expect(shown).toEqual(Array.from({ length: count }, (_, index) => index).filter((index) => index !== cancel));
        for (const page of pages) {
          expect(page.choices.length + Number(page.more) + Number(page.cancel)).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it("skips a Cancel wherever the sheet puts it", () => {
    expect(sheetPages(4, 0)).toEqual([
      { choices: [1, 2], more: true, cancel: false },
      { choices: [3], more: false, cancel: true },
    ]);
  });
});

describe("showActionSheet", () => {
  const alert = jest.spyOn(Alert, "alert");
  const buttons = (call: number) => alert.mock.calls[call][2] as AlertButton[];
  const press = (call: number, text: string) => buttons(call).find((button) => button.text === text)?.onPress?.();

  beforeEach(() => alert.mockReset());

  it("answers with the index the sheet gave the choice, across More", () => {
    const chosen = jest.fn();
    showActionSheet({ title: "Add to", options: ["One", "Two", "Three", "Four", "Cancel"], cancelButtonIndex: 4 }, chosen);
    expect(alert.mock.calls[0][0]).toBe("Add to");
    expect(buttons(0).map((button) => button.text)).toEqual(["One", "Two", "More"]);
    press(0, "More");
    expect(buttons(1).map((button) => button.text)).toEqual(["Cancel", "Three", "Four"]);
    press(1, "Four");
    expect(chosen).toHaveBeenCalledWith(3);
  });

  it("answers with Cancel when the alert is dismissed", () => {
    const chosen = jest.fn();
    showActionSheet({ options: ["Delete", "Cancel"], cancelButtonIndex: 1, destructiveButtonIndex: 0 }, chosen);
    alert.mock.calls[0][3]?.onDismiss?.();
    expect(chosen).toHaveBeenCalledWith(1);
  });
});
