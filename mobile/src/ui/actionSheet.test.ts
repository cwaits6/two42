import { ActionSheetIOS } from "react-native";

import { showActionSheet } from "./actionSheet";

it("gives the iPhone's sheet only what it knows, without the marked choice", () => {
  const shown = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
  const choose = jest.fn();
  const options = { title: "Day", options: ["Sunday", "Monday", "Cancel"], cancelButtonIndex: 2 };
  showActionSheet({ ...options, selectedIndex: 1 }, choose);
  showActionSheet(options, choose);
  expect(shown.mock.calls).toStrictEqual([
    [options, choose],
    [options, choose],
  ]);
});
