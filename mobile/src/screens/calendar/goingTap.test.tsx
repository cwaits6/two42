import { Stack, Tabs, router, type Href } from "expo-router";
import { act, renderRouter, screen } from "expo-router/testing-library";
import { Text } from "react-native";

import EventScreen from "@/app/(member)/g/[groupId]/calendar/[eventId]";
import { withGoingPicked } from "@/shared/questions";

import { everyDateTap, goingTap, withTap } from "./goingTap";

jest.mock("@/ui/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/screens/EventDetail", () => ({
  EventDetail: (props: { eventId: string; goingPicked: number }) => mockDetail(props),
}));
const mockDetail = ({ eventId, goingPicked }: { eventId: string; goingPicked: number }) => <Text>{`${eventId} ${goingPicked}`}</Text>;

describe("a quick Going from Home", () => {
  it("reaches an event left open in Calendar as a new tap, though the router keeps its screen", async () => {
    await renderRouter(
      {
        _layout: () => (
          <Tabs>
            <Tabs.Screen name="index" />
            <Tabs.Screen name="g/[groupId]/calendar" />
          </Tabs>
        ),
        index: () => <Text>Home</Text>,
        "g/[groupId]/calendar/_layout": () => <Stack />,
        "g/[groupId]/calendar/index": () => <Text>Calendar</Text>,
        "g/[groupId]/calendar/[eventId]": EventScreen,
      },
      { initialUrl: "/" },
    );
    const go = (href: string) => act(async () => router.navigate(href as Href));
    const event = "/g/g1/calendar/dinner";
    await go(event);
    expect(screen.getByText("dinner 0")).toBeTruthy();
    for (const tap of [7, 8]) {
      await go("/");
      await go(withTap(withGoingPicked(event), tap));
      expect(screen.getByText(`dinner ${tap}`)).toBeTruthy();
    }
    await go("/");
    await go(event);
    expect(screen.getByText("dinner 0")).toBeTruthy();
  });

  it("counts a link that names no tap as one, and an event opened to be read as none", () => {
    expect(goingTap({ answer: "yes" })).toBe(1);
    expect(goingTap({ tap: "5" })).toBe(0);
  });

  it("is told apart from Going to every date", () => {
    expect([goingTap({ answer: "every", tap: "5" }), everyDateTap({ answer: "every", tap: "5" })]).toEqual([0, 5]);
    expect(everyDateTap({ answer: "yes" })).toBe(0);
  });
});
