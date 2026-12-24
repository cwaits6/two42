import { Stack } from "expo-router";
import { renderRouter, screen } from "expo-router/testing-library";
import type { ComponentType, ReactNode } from "react";
import { Text } from "react-native";

import HomeEventScreen from "@/app/(member)/g/[groupId]/(home)/in/[inGroupId]/event/[eventId]";
import EventScreen from "@/app/(member)/g/[groupId]/calendar/[eventId]";
import AllGroupsEventScreen from "@/app/(member)/g/[groupId]/calendar/in/[inGroupId]/[eventId]";

jest.mock("@/ui/Screen", () => ({ Screen: ({ children }: { children: ReactNode }) => children }));
jest.mock("@/member/ItemGroupScope", () => ({ ItemGroupScope: ({ children }: { children: ReactNode }) => children }));
type MockProps = { eventId: string; occurrence: string | null; message?: string };
jest.mock("@/screens/EventDetail", () => ({
  EventDetail: ({ eventId, occurrence, message }: MockProps) => <MockText>{[eventId, occurrence, message].join(" ")}</MockText>,
}));
const MockText = Text;

// EventDetail asks the server where the message's date is now, so a screen that
// drops the message opens the day the link was sent with.
describe("a link about a host's message", () => {
  it.each<[string, string, ComponentType]>([
    ["a group's calendar", "g/[groupId]/calendar/[eventId]", EventScreen],
    ["the calendar for all groups", "g/[groupId]/calendar/in/[inGroupId]/[eventId]", AllGroupsEventScreen],
    ["Home", "g/[groupId]/(home)/in/[inGroupId]/event/[eventId]", HomeEventScreen],
  ])("reaches the event opened from %s with its message", async (_from, route, Route) => {
    const url = `/${route}`.replace("/(home)", "").replace("[groupId]", "g1").replace("[inGroupId]", "g2").replace("[eventId]", "dinner");
    await renderRouter({ _layout: () => <Stack />, [route]: Route }, { initialUrl: `${url}?occurrence=2099-01-11&message=m1` });
    expect(screen.getByText("dinner 2099-01-11 m1")).toBeTruthy();
  });
});
