import { Alert, Dimensions, Platform } from "react-native";

import { showMessage } from "./showMessage.android";

jest.mock("./churchAdmin/dialog", () => jest.requireActual("./churchAdmin/dialog.android"));

jest.replaceProperty(Platform, "OS", "android");
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const textAt = (fontScale: number) =>
  jest.spyOn(Dimensions, "get").mockReturnValue({ width: 360, height: 640, scale: 2, fontScale } as never);

it("closes on Back", () => {
  textAt(1);
  showMessage("Relationship saved.");
  expect(alert).toHaveBeenLastCalledWith("Relationship saved.", undefined, undefined, { cancelable: true });
});

it("keeps every word of a message too long for Android's title", () => {
  textAt(2);
  const long = "Couldn't put together the group's contacts. Check your connection and try again.";
  showMessage(long);
  expect(alert).toHaveBeenLastCalledWith("two42", long, undefined, { cancelable: true });
});
