import { render } from "@testing-library/react-native";

import NewEvent from "@/app/(member)/g/[groupId]/calendar/new";

import { EventFormScreen } from "./EventForm";

let mockParams: Record<string, string>;
jest.mock("expo-router", () => ({ useLocalSearchParams: () => mockParams }));
jest.mock("./EventForm", () => ({ EventFormScreen: jest.fn(() => null) }));

const asked = () => jest.mocked(EventFormScreen).mock.calls.at(-1)![0];

describe("the Add event address", () => {
  it("hands on the event to copy and the date its page showed", async () => {
    mockParams = { groupId: "g1", in: "g2", copy: "s1", occurrence: "2027-03-18T01:00:00.000Z" };
    await render(<NewEvent />);
    expect(asked()).toEqual({ groupId: "g2", date: null, copyOf: "s1", occurrence: "2027-03-18T01:00:00.000Z" });
  });

  it("opens an empty form for the day it names", async () => {
    mockParams = { groupId: "g1", date: "2027-03-18" };
    await render(<NewEvent />);
    expect(asked()).toEqual({ groupId: "g1", date: "2027-03-18", copyOf: undefined, occurrence: null });
  });
});
