import { getDefaultCalendarSync, requestCalendarPermissions } from "expo-calendar";
import { Alert } from "react-native";

import type { Event } from "@/data/types";

import { addToCalendar } from "./addToCalendar";
import { addSupperToCalendar } from "./supperClub/addSupperToCalendar";

jest.mock("expo-calendar", () => ({ getDefaultCalendarSync: jest.fn(), requestCalendarPermissions: jest.fn() }));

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
const form = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  allow(true);
  form.mockResolvedValue({});
  jest.mocked(getDefaultCalendarSync).mockReturnValue({ addEventWithForm: form } as never);
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

describe("Add to calendar on iPhone", () => {
  it("opens the default calendar's form with the event, its join link in the form's own field", async () => {
    await addToCalendar(event);
    expect(permission).toHaveBeenCalledWith(true);
    expect(form.mock.calls).toEqual([[{ ...eventForm, notes: "Bring a Bible.", url: "https://meet.example/abc" }]]);
  });

  it("opens it with the supper", async () => {
    await addSupperToCalendar(supper);
    expect(form.mock.calls).toEqual([[supperForm]]);
  });

  it.each(both)("says calendar access is off for %s, with no buttons of its own", async (_name, add) => {
    allow(false);
    await add();
    expect(alert.mock.calls).toEqual([["Calendar access is off", "Turn on calendar access for two42 in Settings to add events."]]);
    expect(form).not.toHaveBeenCalled();
  });

  it.each(both)("says so when the form doesn't open for %s", async (_name, add) => {
    form.mockRejectedValue(new Error("no"));
    await add();
    expect(alert.mock.calls).toEqual([["Couldn’t open your calendar", "Try again.", undefined, { cancelable: true }]]);
  });
});
