import { sheetRequest, showActionSheet } from "./actionSheet.android";

afterEach(() => sheetRequest.get()?.answer());

const five = { title: "Add to", options: ["One", "Two", "Three", "Four", "Cancel"], cancelButtonIndex: 4 };

describe("showActionSheet on Android", () => {
  it("holds one sheet with every choice, and answers with the index the caller gave it", () => {
    const chosen = jest.fn();
    showActionSheet(five, chosen);
    expect(sheetRequest.get()?.options.options).toEqual(five.options);
    sheetRequest.get()?.answer(3);
    expect(chosen.mock.calls).toEqual([[3]]);
    expect(sheetRequest.get()).toBeNull();
  });

  it("answers once, though the sheet can report its dismissal after a choice", () => {
    const chosen = jest.fn();
    showActionSheet(five, chosen);
    const request = sheetRequest.get()!;
    request.answer(0);
    request.answer();
    expect(chosen.mock.calls).toEqual([[0]]);
  });

  it("answers a dismissed sheet with Cancel, and stays silent when it has none", () => {
    const chosen = jest.fn();
    showActionSheet(five, chosen);
    sheetRequest.get()?.answer();
    expect(chosen.mock.calls).toEqual([[4]]);
    const silent = jest.fn();
    showActionSheet({ options: ["One"] }, silent);
    sheetRequest.get()?.answer();
    expect(silent).not.toHaveBeenCalled();
  });

  it("shows the sheet a choice opens", () => {
    showActionSheet(five, () => showActionSheet({ title: "Second", options: ["Yes"] }, jest.fn()));
    const first = sheetRequest.get()!;
    first.answer(0);
    expect(sheetRequest.get()?.options.title).toBe("Second");
    // The first sheet's late dismissal leaves the second on screen.
    first.answer();
    expect(sheetRequest.get()?.options.title).toBe("Second");
  });

  it("answers the open sheet with Cancel when another takes its place", () => {
    const chosen = jest.fn();
    showActionSheet(five, chosen);
    showActionSheet({ title: "Second", options: ["Yes"] }, jest.fn());
    expect(chosen.mock.calls).toEqual([[4]]);
    expect(sheetRequest.get()?.options.title).toBe("Second");
  });
});
