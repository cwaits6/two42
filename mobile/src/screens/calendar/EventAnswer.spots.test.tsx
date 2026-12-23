import { fireEvent, render, screen } from "@testing-library/react-native";

import type { Event, ReplySummary, RsvpStatus } from "@/data/types";
import { NO_COUNTS, NO_HEAD_COUNT_SETTINGS, type AnswerCounts, type HeadCountSettings } from "@/shared/headCounts";
import { FULL_HELP, HOST_ONLY_LINE, LOWER_ONLY_HELP, NO_DATE_SPOTS, type DateSpots, type PositionRow } from "@/shared/spots";

import { EventAnswer } from "./EventAnswer";

const person = (id: string, first_name: string, status: RsvpStatus | null) => ({
  id,
  first_name,
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  family_id: "f1",
  relationship: id === "me" ? ("primary" as const) : ("child" as const),
  status,
});
const ASKS: HeadCountSettings = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true };
const COUNTS: AnswerCounts = { others_adults: 1, others_kids: 0, childcare_kids: 1 };
const LIMITED: DateSpots = { ...NO_DATE_SPOTS, limited: true, left: 0 };
const CLOSED: DateSpots = { ...NO_DATE_SPOTS, replyBy: "Friday, October 31 at 5:00 PM", closed: true };
const place = (profile_id: string, first_name: string, position: number): PositionRow => ({
  event_id: "e1" as Event["id"],
  occurrence_date: "2031-11-02",
  profile_id,
  first_name,
  position,
  from_series: false,
});

const onSave = jest.fn(async () => true);
beforeEach(() => jest.clearAllMocks());

type Given = {
  mine?: RsvpStatus | null;
  sam?: RsvpStatus | null;
  chosen?: string[];
  waitingIds?: string[];
  settings?: HeadCountSettings;
  counts?: AnswerCounts;
};
async function show(spots: DateSpots, { mine = null, sam = null, chosen = ["me"], waitingIds = [], settings = NO_HEAD_COUNT_SETTINGS, counts = NO_COUNTS }: Given = {}) {
  const replies: ReplySummary = {
    going: 0,
    maybe: 0,
    goingNames: [],
    mine,
    household: [person("me", "Henry", mine), person("s", "Sam", sam)],
    waitingIds,
    headCounts: settings.ask_head_counts ? { totals: { adults: 1, kids: 1, others: 1, childcare_kids: null }, own: counts, sets: [] } : undefined,
  };
  await render(
    <EventAnswer
      replies={replies}
      viewerId="me"
      chosenIds={chosen}
      saving={null}
      settings={settings}
      spots={spots}
      onToggle={jest.fn()}
      onChooseOnlySelf={jest.fn()}
      onSave={onSave}
      onSaveEvery={jest.fn()}
    />,
  );
}
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const facts = () => screen.getByTestId("spot-facts");
const off = () => ["yes", "maybe", "no"].filter((status) => screen.getByTestId(`event-reply-${status}`).props.accessibilityState.disabled);
const number = (testID: string) => screen.getByTestId(testID).props.accessibilityValue.text;

describe("an answer on a date with a spot limit", () => {
  it("says the date is full and how to join its list", async () => {
    await show(LIMITED);
    expect(facts()).toHaveTextContent("Full");
    expect(screen.getByTestId("answer-place")).toHaveTextContent(FULL_HELP);
    expect(off()).toEqual([]);
  });

  it("says how many spots are left, and nothing about a list", async () => {
    await show({ ...LIMITED, left: 1 });
    expect(facts()).toHaveTextContent("1 spot left");
    expect(screen.queryByTestId("answer-place")).toBeNull();
  });

  it("shows the member's place and their household's, and nobody waiting under Going", async () => {
    await show({ ...LIMITED, positions: [place("s", "Sam", 2), place("me", "Henry", 1)] }, { mine: "yes", sam: "yes", waitingIds: ["me", "s"] });
    expect(screen.getByTestId("folded-answer")).toHaveTextContent("You’re number 1 on the waiting list.");
    expect(screen.getByTestId("answer-place")).toHaveTextContent("Sam is number 2 on the waiting list.");
    expect(screen.queryByText(/^Going/)).toBeNull();
    await press("Change answer");
    expect(screen.getByTestId("event-reply-yes").props.accessibilityState.selected).toBe(true);
    expect(screen.getByText("You’re number 1 on the waiting list.")).toBeTruthy();
  });

  it("tells a member with a spot that they're going, beside a kid who waits", async () => {
    await show({ ...LIMITED, positions: [place("s", "Sam", 1)] }, { mine: "yes", sam: "yes", waitingIds: ["s"] });
    expect(screen.getByTestId("folded-answer")).toHaveTextContent("You’re going.");
    expect(screen.getByTestId("answer-place")).toHaveTextContent("Sam is number 1 on the waiting list.");
    expect(screen.getByText("Going: You")).toBeTruthy();
  });

  it("never says a member whose place couldn't be read is going", async () => {
    await show({ ...LIMITED, left: null }, { mine: "yes", waitingIds: ["me"] });
    expect(screen.queryByText(/going/i)).toBeNull();
  });
});

describe("an answer after the reply-by date", () => {
  it("says until when an open date takes replies", async () => {
    await show({ ...CLOSED, closed: false });
    expect(facts()).toHaveTextContent("Reply by Friday, October 31 at 5:00 PM");
    expect(off()).toEqual([]);
  });

  it("leaves only Can't go to a member with no answer", async () => {
    await show(CLOSED);
    expect(facts()).toHaveTextContent(
      "Replies closed on Friday, October 31 at 5:00 PM. You can still change to Can’t go or lower your numbers.",
    );
    expect(off()).toEqual(["yes", "maybe"]);
    await press("Can’t go");
    expect(onSave).toHaveBeenCalledWith(["me"], "no", "no");
  });

  it("lets a member on Going lower the counts and never raise them", async () => {
    await show(CLOSED, { mine: "yes", sam: "yes", settings: ASKS, counts: COUNTS });
    await press("Change answer");
    expect(off()).toEqual(["maybe"]);
    expect(screen.getByText(LOWER_ONLY_HELP)).toBeTruthy();
    await press("Increase Adults");
    await press("Increase Kids");
    await press("Increase How many kids?");
    expect([number("others-adults"), number("others-kids"), number("childcare-kids")]).toEqual(["1", "0", "1"]);
    await press("Decrease Adults");
    await press("Save");
    expect(onSave).toHaveBeenCalledWith(["me"], "yes", "yes", expect.objectContaining({ counts: { ...COUNTS, others_adults: 0 } }));
  });

  it("saves a host's Going for the host alone when others are chosen, and says so", async () => {
    await show({ ...CLOSED, isHost: true }, { chosen: ["me", "s"] });
    expect(off()).toEqual([]);
    expect(screen.getByText(HOST_ONLY_LINE)).toBeTruthy();
    await press("Going");
    expect(onSave).toHaveBeenLastCalledWith(["me"], "yes", "yes");
  });

  it("doesn't cap a host's own counts", async () => {
    await show({ ...CLOSED, isHost: true }, { mine: "yes", sam: "yes", settings: ASKS, counts: COUNTS });
    await press("Change answer");
    expect(screen.queryByText(LOWER_ONLY_HELP)).toBeNull();
    await press("Increase Adults");
    expect(number("others-adults")).toBe("2");
    await press("Save");
    expect(onSave).toHaveBeenCalledWith(["me"], "yes", "yes", expect.objectContaining({ counts: { ...COUNTS, others_adults: 2 } }));
  });

  it("still saves a host's Can't go for everyone chosen", async () => {
    await show({ ...CLOSED, isHost: true }, { chosen: ["me", "s"] });
    await press("Can’t go");
    expect(onSave).toHaveBeenLastCalledWith(["me", "s"], "no", "no");
  });

  it("turns Going and Maybe off when the host isn't chosen", async () => {
    await show({ ...CLOSED, isHost: true }, { chosen: ["s"] });
    expect(off()).toEqual(["yes", "maybe"]);
    expect(screen.queryByText(HOST_ONLY_LINE)).toBeNull();
  });
});
