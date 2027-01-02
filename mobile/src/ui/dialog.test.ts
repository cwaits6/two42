import { Alert } from "react-native";

import { showDialog, type DialogArguments } from "./dialog";

it.each<[string, DialogArguments]>([
  ["a title alone", ["Not saved"]],
  ["a message", ["Not saved", "Try again."]],
  ["a question", ["Delete this?", undefined, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive" }]]],
  ["a message that needs its button", ["Saved", undefined, [{ text: "OK" }], { cancelable: false }]],
])("gives the iPhone's alert %s exactly as it was asked", (_what, asked) => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  showDialog(...asked);
  expect(alert.mock.calls).toEqual([asked]);
  alert.mockRestore();
});
