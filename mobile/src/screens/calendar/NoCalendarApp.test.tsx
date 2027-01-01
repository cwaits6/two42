import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { AccessibilityInfo, Alert, Platform, Share } from "react-native";

import { logWarn } from "@/log";

import { NoCalendarApp } from "./NoCalendarApp";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));

const LINK = "https://two42.example/api/calendar/feed.ics?token=s3cr3t-token";
const source = { route: "/subscribe-calendar", name: "Calendar subscription link" };
const setString = jest.mocked(Clipboard.setStringAsync);
let announce: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, "OS", "android");
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  setString.mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

describe("the message for a calendar link no app opens", () => {
  it("says what to do on a computer and in another calendar app", async () => {
    await render(<NoCalendarApp link={LINK} source={source} />);
    expect(screen.getByRole("alert")).toHaveTextContent("No calendar app opened the link");
    expect(
      screen.getByText(
        "Google Calendar adds a calendar by link only on a computer. Send yourself the link. On the computer, open Google Calendar, select + beside Other calendars, choose From URL and paste it.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("For another calendar app, copy the link and paste it where the app adds a calendar by URL."),
    ).toBeTruthy();
  });

  it("copies the link, out of the clipboard's preview, and says so", async () => {
    await render(<NoCalendarApp link={LINK} source={source} />);
    await fireEvent.press(screen.getByLabelText("Copy link"));
    expect(setString).toHaveBeenCalledWith(LINK, { android: { isSensitive: true } });
    expect(await screen.findByLabelText("Link copied")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Link copied");
  });

  it.each([
    ["answers no", () => setString.mockResolvedValue(false)],
    ["fails", () => setString.mockRejectedValue(new Error(`no ${LINK}`))],
  ])("keeps Share link when the clipboard %s, and logs no link", async (_name, refuse) => {
    refuse();
    await render(<NoCalendarApp link={LINK} source={source} />);
    await fireEvent.press(screen.getByLabelText("Copy link"));
    expect(await screen.findByText("Couldn't copy the link.")).toBeTruthy();
    expect(screen.getByLabelText("Copy link")).toBeTruthy();
    expect(screen.getByLabelText("Share link")).toBeEnabled();
    expect(jest.mocked(logWarn).mock.calls).toEqual([
      ["Calendar subscription link could not be copied", undefined, { route: "/subscribe-calendar" }],
    ]);
  });

  it("says when the link could not be shared, without the link", async () => {
    jest.spyOn(Share, "share").mockRejectedValue(new Error(`no ${LINK}`));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<NoCalendarApp link={LINK} source={source} />);
    await fireEvent.press(screen.getByLabelText("Share link"));
    expect(alert.mock.calls).toEqual([["Couldn’t share your calendar link", "Try again.", undefined, { cancelable: true }]]);
    expect(jest.mocked(logWarn).mock.calls).toEqual([
      ["Calendar subscription link could not be shared", undefined, { route: "/subscribe-calendar" }],
    ]);
  });

  it("announces nothing for a copy that ends after the message is gone", async () => {
    let end: (copied: boolean) => void = () => {};
    setString.mockReturnValue(new Promise((resolve) => (end = resolve)));
    const view = await render(<NoCalendarApp link={LINK} source={source} />);
    await fireEvent.press(screen.getByLabelText("Copy link"));
    await view.unmount();
    await act(async () => end(true));
    expect(announce).not.toHaveBeenCalled();
  });
});
