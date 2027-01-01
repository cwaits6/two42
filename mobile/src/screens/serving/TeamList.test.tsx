import { fireEvent, render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import type { ServingRosterMember } from "@/data/servingBackend";

import type { TeamCard } from "./servingList";
import { TeamList } from "./TeamList";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));

const member = (n: number, is_leader = false): ServingRosterMember => ({
  id: `u${n}`,
  first_name: `Person${String(n).padStart(2, "0")}`,
  last_name: "Sampleton",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  is_leader,
});
const people = (count: number, leads = 0) => Array.from({ length: count }, (_, i) => member(i + 1, i < leads));

const card = (over: Partial<TeamCard> = {}): TeamCard => ({
  id: "t1",
  name: "Welcome Team",
  color: null,
  lead: false,
  lines: ["Greets people"],
  opens: false,
  members: [],
  showEmptyRoster: true,
  ...over,
});

const onOpen = jest.fn();
const show = (roster: TeamCard[], signUp: TeamCard[] = []) => render(<TeamList list={{ signUp, roster }} selected={null} onOpen={onOpen} />);
const avatars = (id = "t1") => screen.getByTestId(`serving-team-avatars-${id}`).children.length;

beforeEach(() => jest.clearAllMocks());

describe("a team card's members", () => {
  it.each([
    [3, 3, "3 people"],
    [40, 5, "40 people"],
    [1, 1, "1 person"],
  ])("shows %i as %i photos and the count", async (count, photos, line) => {
    await show([card({ members: people(count) })]);
    expect(avatars()).toBe(photos);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText("Person01 Sampleton")).toBeNull();
  });

  it.each([
    [0, null],
    [1, "Team lead: Person01 Sampleton"],
    [3, "Team leads: Person01 Sampleton and 2 more"],
  ])("names the team lead on one line (%i leads)", async (leads, line) => {
    await show([card({ members: people(6, leads) })]);
    if (line) expect(screen.getByText(line).props.numberOfLines).toBe(1);
    else expect(screen.queryByText(/^Team leads?:/)).toBeNull();
  });

  it("says a roster team has nobody yet, and leaves an empty sign-up team's roster out", async () => {
    await show([card()], [card({ id: "t2", name: "Serving Team", opens: true, showEmptyRoster: false })]);
    expect(screen.getAllByText("No one is on this team yet.")).toHaveLength(1);
    expect(screen.queryByText("Show all")).toBeNull();
  });
});

describe("Show all", () => {
  it("lists everyone on a card that does not open, and hides them again", async () => {
    await show([card({ members: people(40, 1) })]);
    const toggle = screen.getByLabelText("Show all, Welcome Team");
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(toggle);
    expect(screen.getAllByLabelText(/Sampleton/)).toHaveLength(40);
    expect(screen.getByLabelText("Person01 Sampleton, Team lead")).toBeTruthy();
    expect(screen.getByLabelText("Person40 Sampleton")).toBeTruthy();
    expect(avatars()).toBe(5);
    await fireEvent.press(screen.getByLabelText("Show less, Welcome Team"));
    expect(screen.queryByLabelText("Person40 Sampleton")).toBeNull();
    expect(screen.getByText("Show all")).toBeTruthy();
  });

  it("is left off a card that opens, which reads the count and the team lead, not each name", async () => {
    await show([], [card({ opens: true, lead: true, members: people(40, 2), showEmptyRoster: false })]);
    expect(screen.queryByText("Show all")).toBeNull();
    const opened = screen.getByTestId("serving-team-t1");
    expect(opened.props.accessibilityLabel).toBe(
      "Welcome Team, Team lead, Greets people, 40 people, Team leads: Person01 Sampleton and 1 more",
    );
    await fireEvent.press(opened);
    expect(onOpen).toHaveBeenCalledWith("t1");
  });

  it("reads an opening card with nobody on it as the empty line", async () => {
    await show([card({ opens: true })]);
    expect(screen.getByTestId("serving-team-t1").props.accessibilityLabel).toBe("Welcome Team, Greets people, No one is on this team yet.");
  });
});

describe("a team card's request line", () => {
  it("shows You can ask to join on a card that opens, and reads it with the card", async () => {
    await show([card({ opens: true, lines: ["Greets people", "You can ask to join"], members: people(2, 1) })]);
    expect(screen.getByText("You can ask to join")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Welcome Team, Greets people, You can ask to join, 2 people, Team lead: Person01 Sampleton"));
    expect(onOpen).toHaveBeenCalledWith("t1");
  });

  it("shows Request sent while the request waits", async () => {
    await show([], [card({ opens: true, lines: ["Request sent"], showEmptyRoster: false })]);
    expect(screen.getByText("Request sent")).toBeTruthy();
  });

  it("opens nothing from a card the server says is closed to the viewer", async () => {
    await show([card({ opens: false, members: people(2) })]);
    await fireEvent.press(screen.getByText("Welcome Team"));
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("a card at the largest text size", () => {
  const { Platform, StyleSheet } = ReactNative;
  const os = Platform.OS;
  const lead = "Team lead: Person01 Sampleton";
  const inRows = (view: ReturnType<typeof screen.getByText> | null): string[] =>
    view ? [...inRows(view.parent), String(StyleSheet.flatten(view.props.style)?.flexDirection)] : [];
  beforeEach(() => {
    jest.spyOn(ReactNative, "useWindowDimensions").mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 2 });
  });
  afterEach(() => {
    Platform.OS = os;
    jest.restoreAllMocks();
  });

  it("gives the whole lead line on Android, with the chevron still beside the words", async () => {
    Platform.OS = "android";
    await show([card({ opens: true, members: people(2, 1) })]);
    expect(screen.getByText(lead).props.numberOfLines).toBeUndefined();
    expect(inRows(screen.getByText("Greets people")).slice(-4)).toContain("row");
  });

  it("stays as it was on the iPhone", async () => {
    await show([card({ opens: true, members: people(2, 1) })]);
    expect(screen.getByText(lead).props.numberOfLines).toBe(1);
    expect(inRows(screen.getByText("Greets people"))).not.toContain("row");
  });
});
