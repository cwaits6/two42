import { shareAsync } from "expo-sharing";
import { Share } from "react-native";

import { shareFile } from "./shareFile.android";

jest.mock("expo-sharing", () => ({ shareAsync: jest.fn(() => Promise.resolve()) }));

it("shares a file on Android through the module that can, and passes its failure on", async () => {
  const text = jest.spyOn(Share, "share");
  await shareFile("file:///cache/members.csv");
  expect(shareAsync).toHaveBeenCalledWith("file:///cache/members.csv");
  expect(text).not.toHaveBeenCalled();
  jest.mocked(shareAsync).mockRejectedValueOnce(new Error("no app"));
  await expect(shareFile("file:///cache/members.csv")).rejects.toThrow("no app");
});
