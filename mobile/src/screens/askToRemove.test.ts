import { Alert } from "react-native";

import { askToRemove } from "./askToRemove";

it("asks in the iPhone's alert, Cancel first and the other button red", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const confirm = jest.fn();
  askToRemove("Block Ava?", "They aren’t told.", "Block", confirm);
  expect(alert).toHaveBeenCalledWith("Block Ava?", "They aren’t told.", [
    { text: "Cancel", style: "cancel" },
    { text: "Block", style: "destructive", onPress: confirm },
  ]);
  expect(confirm).not.toHaveBeenCalled();
});
