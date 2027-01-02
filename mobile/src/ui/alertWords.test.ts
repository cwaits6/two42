import { Dimensions, Platform } from "react-native";

import { alertWords } from "./alertWords";

const os = Platform.OS;
const phone = (width: number, height: number, fontScale: number) =>
  jest.spyOn(Dimensions, "get").mockReturnValue({ width, height, scale: 2, fontScale });

const QUESTION = "Remove Ava & Noah Sampleton from Sun, Jan 3?";

beforeEach(() => {
  Platform.OS = "android";
});
afterEach(() => {
  Platform.OS = os;
  jest.restoreAllMocks();
});

describe("alertWords", () => {
  it.each([
    ["fits at the usual text size", 412, 915, 1, QUESTION],
    ["is short at the largest", 412, 915, 2, "Can't host this supper?"],
  ])("leaves a title that %s", (_why, width, height, fontScale, title) => {
    phone(width, height, fontScale);
    expect(alertWords(title, "More.", "Heading")).toEqual([title, "More."]);
  });

  it.each([
    ["large text", 412, 915, 2, QUESTION],
    ["large text on a phone on its side", 915, 412, 2, QUESTION],
    ["a long name", 360, 640, 1, "Remove Bartholomew Featherstonehaugh-Cholmondeley from Hospitality?"],
    ["one long word", 360, 640, 2, "Delete Hospitalitycommittee2027?"],
  ])("moves a title Android would cut for %s into the message, whole", (_why, width, height, fontScale, title) => {
    phone(width, height, fontScale);
    expect(alertWords(title, "More.", "Heading")).toEqual(["Heading", `${title}\n\nMore.`]);
    expect(alertWords(title, undefined, "Heading")).toEqual(["Heading", title]);
  });

  it("changes nothing on the iPhone, whose titles wrap", () => {
    Platform.OS = "ios";
    phone(360, 640, 3);
    expect(alertWords(QUESTION, undefined, "Heading")).toEqual([QUESTION, undefined]);
  });
});
