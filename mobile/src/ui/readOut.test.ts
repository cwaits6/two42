import { renderHook } from "@testing-library/react-native";
import { AccessibilityInfo, Platform } from "react-native";

import { readOutOnAndroid, useReadOut, useReadOutOnAndroid } from "./readOut";

const said = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
const os = Platform.OS;
beforeEach(() => {
  jest.useFakeTimers();
  said.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  Platform.OS = os;
});

it("waits for a closing sheet, then says the words once", async () => {
  const { rerender } = await renderHook(() => useReadOut("Saved."));
  jest.advanceTimersByTime(599);
  expect(said).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  await rerender({});
  jest.advanceTimersByTime(600);
  expect(said.mock.calls).toEqual([["Saved."]]);
});

it("says the same words again for a new occasion, and nothing once the page is gone", async () => {
  const { rerender, unmount } = await renderHook(({ notice }: { notice: { text: string } }) => useReadOut(notice.text, notice), {
    initialProps: { notice: { text: "Saved." } },
  });
  jest.advanceTimersByTime(600);
  await rerender({ notice: { text: "Saved." } });
  jest.advanceTimersByTime(600);
  expect(said).toHaveBeenCalledTimes(2);
  await rerender({ notice: { text: "Saved." } });
  await unmount();
  jest.advanceTimersByTime(600);
  expect(said).toHaveBeenCalledTimes(2);
});

it("says a notice once on Android when a covered page draws it too, whichever page stays", async () => {
  Platform.OS = "android";
  const notice = { text: "Draft saved." };
  const draw = () => renderHook(() => useReadOutOnAndroid(notice.text, notice));
  const closed = await draw();
  await draw();
  await draw();
  await closed.unmount();
  jest.advanceTimersByTime(600);
  await draw();
  jest.advanceTimersByTime(600);
  expect(said.mock.calls).toEqual([["Draft saved."]]);
  await renderHook(() => useReadOutOnAndroid("Draft saved.", { text: "Draft saved." }));
  jest.advanceTimersByTime(600);
  expect(said).toHaveBeenCalledTimes(2);
});

it.each([
  ["ios", 0],
  ["android", 2],
] as const)("leaves Android's extra words out on iPhone (%s)", async (platform, times) => {
  Platform.OS = platform;
  readOutOnAndroid("Greeters, 2 of 5");
  await renderHook(() => useReadOutOnAndroid("It was refused."));
  jest.advanceTimersByTime(600);
  expect(said).toHaveBeenCalledTimes(times);
});
