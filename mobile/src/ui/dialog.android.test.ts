import { dialogRequests, showDialog } from "./dialog.android";

const titles = () => dialogRequests.get().map((request) => request.title);

afterEach(() => {
  for (const request of dialogRequests.get()) request.answer();
});

describe("showDialog on Android", () => {
  it("gives a message with no buttons one, OK, and closes on Back", () => {
    showDialog("Not saved", "Try again.");
    expect(dialogRequests.get()).toEqual([expect.objectContaining({ title: "Not saved", message: "Try again.", buttons: [{ text: "OK" }], cancelable: true })]);
  });

  it("runs the chosen button once, after the dialog has gone", () => {
    const left = jest.fn(() => expect(dialogRequests.get()).toEqual([]));
    const kept = jest.fn();
    showDialog("Leave?", undefined, [{ text: "Keep editing", style: "cancel", onPress: kept }, { text: "Leave", onPress: left }]);
    const [request] = dialogRequests.get();
    request.answer(1);
    request.answer(0);
    expect(left).toHaveBeenCalledTimes(1);
    expect(kept).not.toHaveBeenCalled();
  });

  it("runs no button when it is dismissed, Cancel included", () => {
    const ran = jest.fn();
    showDialog("Leave?", undefined, [{ text: "Cancel", style: "cancel", onPress: ran }, { text: "Leave", onPress: ran }]);
    dialogRequests.get()[0].answer();
    expect(ran).not.toHaveBeenCalled();
    expect(dialogRequests.get()).toEqual([]);
  });

  it("shows two messages one after the other", () => {
    showDialog("First");
    showDialog("Second");
    expect(titles()).toEqual(["First", "Second"]);
    dialogRequests.get()[0].answer(0);
    expect(titles()).toEqual(["Second"]);
  });

  it("asks a question once however often it is asked before the answer, and again after it", () => {
    const left = jest.fn();
    const ask = () => showDialog("Leave?", "It is lost.", [{ text: "Stay", style: "cancel" }, { text: "Leave", onPress: left }]);
    ask();
    showDialog("Leave?", "Something else is lost.");
    ask();
    expect(titles()).toEqual(["Leave?", "Leave?"]);
    dialogRequests.get()[0].answer(1);
    expect(left).toHaveBeenCalledTimes(1);
    ask();
    expect(titles()).toHaveLength(2);
  });

  it("shows the dialog a button opens", () => {
    showDialog("First", undefined, [{ text: "Go on", onPress: () => showDialog("Second") }]);
    dialogRequests.get()[0].answer(0);
    expect(titles()).toEqual(["Second"]);
  });

  it("keeps a message that must be answered", () => {
    showDialog("Saved", undefined, [{ text: "OK" }], { cancelable: false });
    expect(dialogRequests.get()[0].cancelable).toBe(false);
  });
});
