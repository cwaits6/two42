import { getCalendars, requestCalendarPermissions } from "expo-calendar";
import { Alert, Linking } from "react-native";

import type { Event } from "@/data/types";
import { logWarn } from "@/log";

import { addToCalendar } from "./addToCalendar";
import { addSupperToCalendar } from "./supperClub/addSupperToCalendar";

jest.mock("expo-calendar", () => ({ getCalendars: jest.fn(), requestCalendarPermissions: jest.fn() }));
// Tests resolve modules as the iPhone does.
jest.mock("./calendar/phoneCalendar", () => jest.requireActual("./calendar/phoneCalendar.android"));

const event = {
  id: "e1",
  title: "Weekly study",
  start_time: "2027-01-10T15:00:00Z",
  end_time: "2027-01-10T16:00:00Z",
  location: "Room 2",
  description: "Bring a Bible.",
  meeting_url: "https://meet.example/abc",
} as Event;
const supper = { supperId: "s1", startsAt: "2027-01-12T23:00:00Z", lengthMinutes: 120, address: "1 Sample St", calendarTitle: "Supper club" };
const supperForm = {
  title: "Supper club",
  startDate: new Date("2027-01-12T23:00:00Z"),
  endDate: new Date("2027-01-13T01:00:00Z"),
  location: "1 Sample St",
};
const eventForm = {
  title: "Weekly study",
  startDate: new Date("2027-01-10T15:00:00Z"),
  endDate: new Date("2027-01-10T16:00:00Z"),
  location: "Room 2",
};
const both: [string, () => Promise<void>][] = [
  ["an event", () => addToCalendar(event)],
  ["a supper", () => addSupperToCalendar(supper)],
];
const permission = jest.mocked(requestCalendarPermissions);
const allow = (granted: boolean) => permission.mockResolvedValue({ granted } as Awaited<ReturnType<typeof requestCalendarPermissions>>);
let alert: jest.SpyInstance;

const calendar = (isPrimary: boolean, allowsModifications: boolean) => ({
  isPrimary,
  allowsModifications,
  addEventWithForm: jest.fn(async () => ({})),
});
const phoneHas = (...calendars: ReturnType<typeof calendar>[]) => jest.mocked(getCalendars).mockResolvedValue(calendars as never);

beforeEach(() => {
  jest.clearAllMocks();
  allow(true);
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

describe("Add to calendar on Android", () => {
  it.each(both)("opens the form on the primary calendar that takes events for %s", async (_name, add) => {
    const [holidays, other, primary] = [calendar(true, false), calendar(false, true), calendar(true, true)];
    phoneHas(holidays, other, primary);
    await add();
    expect(primary.addEventWithForm).toHaveBeenCalledTimes(1);
    expect(holidays.addEventWithForm).not.toHaveBeenCalled();
    expect(other.addEventWithForm).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("opens it on the first calendar that takes events when no primary one does", async () => {
    const [primary, first, second] = [calendar(true, false), calendar(false, true), calendar(false, true)];
    phoneHas(primary, first, second);
    await addToCalendar(event);
    expect(first.addEventWithForm).toHaveBeenCalledTimes(1);
    expect(second.addEventWithForm).not.toHaveBeenCalled();
  });

  it.each([
    ["the description, then the join link", {}, "Bring a Bible.\n\nhttps://meet.example/abc"],
    ["the join link alone when there is no description", { description: null }, "https://meet.example/abc"],
    ["the join link alone when the description is blank", { description: " \n" }, "https://meet.example/abc"],
    ["the description alone when there is no join link", { meeting_url: null }, "Bring a Bible."],
    ["nothing when there is neither", { description: null, meeting_url: null }, undefined],
  ])("fills in the event with %s", async (_name, change, notes) => {
    const only = calendar(false, true);
    phoneHas(only);
    await addToCalendar({ ...event, ...change } as Event);
    expect(only.addEventWithForm.mock.calls).toEqual([[{ ...eventForm, notes }]]);
  });

  it("fills in the supper", async () => {
    const only = calendar(false, true);
    phoneHas(only);
    await addSupperToCalendar(supper);
    expect(only.addEventWithForm.mock.calls).toEqual([[supperForm]]);
  });

  describe.each(both)("for %s", (_name, add) => {
    it.each([
      ["has no calendar", []],
      ["has only calendars that take no events", [calendar(true, false), calendar(false, false)]],
    ])("says the calendar didn't open when the phone %s", async (_phone, calendars) => {
      phoneHas(...calendars);
      await add();
      expect(alert.mock.calls).toEqual([["Couldn’t open your calendar", "Try again.", undefined, { cancelable: true }]]);
    });

    it("says so when the form doesn't open", async () => {
      const only = calendar(true, true);
      only.addEventWithForm.mockRejectedValue(new Error("No Activity found to handle Intent"));
      phoneHas(only);
      await add();
      expect(alert.mock.calls).toEqual([["Couldn’t open your calendar", "Try again.", undefined, { cancelable: true }]]);
    });

    it("offers Open Settings when calendar access is denied, and survives Settings not opening", async () => {
      const settings = jest.spyOn(Linking, "openSettings").mockRejectedValue(new Error("no"));
      allow(false);
      await add();
      expect(getCalendars).not.toHaveBeenCalled();
      const [title, text, buttons] = alert.mock.calls[0];
      expect([title, text]).toEqual(["Calendar access is off", "Turn on calendar access for two42 in Settings to add events."]);
      expect(buttons.map((button: { text: string }) => button.text)).toEqual(["Cancel", "Open Settings"]);
      expect(settings).not.toHaveBeenCalled();
      buttons[1].onPress();
      await Promise.resolve();
      await Promise.resolve();
      expect(settings).toHaveBeenCalledTimes(1);
      expect(jest.mocked(logWarn).mock.calls[0][0]).toBe("Settings could not be opened");
    });
  });
});
