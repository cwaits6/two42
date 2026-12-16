import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import type { KeyValueStorage } from "@/groups/activeGroup";
import type { ReactionInUse } from "@/shared/reactionUsage";

import { ReactionRow } from "./ReactionRow";
import { createReactionUsage, type ReactionUsageStore } from "./reactionUsageStore";

jest.mock("./loadEmoji", () => ({
  loadEmoji: async () => [
    {
      key: "activities",
      name: "Activities",
      icon: "⚽",
      emoji: [
        { emoji: "🎉", name: "party popper", search: "party popper" },
        { emoji: "🥳", name: "partying face", search: "partying face" },
        {
          emoji: "🙌",
          name: "raising hands",
          search: "raising hands",
          skins: { 4: { emoji: "🙌🏾", name: "raising hands: medium-dark skin tone" } },
        },
      ],
    },
  ],
}));
jest.mock("./reactionUsage", () => ({ reactionUsage: null }));

function memory(initial: Record<string, string> = {}): KeyValueStorage & { values: Record<string, string> } {
  const values = { ...initial };
  return {
    values,
    getItem: async (key) => values[key] ?? null,
    setItem: async (key, value) => {
      values[key] = value;
    },
    removeItem: async (key) => {
      delete values[key];
    },
  };
}

const onToggle = jest.fn();

/** The row's buttons, in the order shown. */
const order = () => screen.getAllByTestId(/^reaction-(?!other|total|names)/).map((chip) => chip.props.accessibilityLabel);

async function show(usage: ReactionUsageStore, tallies: ReactionInUse[] = [], personId = "ann") {
  await render(<ReactionRow tallies={tallies} personId={personId} busy={false} onToggle={onToggle} usage={usage} />);
  await waitFor(() => expect(usage.held(personId)).not.toBeNull());
}

beforeEach(() => {
  jest.clearAllMocks();
  onToggle.mockResolvedValue({ ok: true });
});

describe("ReactionRow", () => {
  it("offers the six defaults, in order, then the picker", async () => {
    await show(createReactionUsage(memory()));
    expect(order()).toEqual(["❤️", "👍", "😂", "🙏", "😮", "😢"].map((emoji) => `React with ${emoji}`));
    expect(screen.getByLabelText("React with another emoji")).toBeTruthy();
  });

  it("puts the person's most-used emoji first, and keeps another person's out", async () => {
    const usage = createReactionUsage(memory());
    await usage.record("ann", "🔥");
    await usage.record("ann", "🎉");
    await usage.record("ann", "🎉");
    await usage.record("ben", "✅");
    await show(usage);
    expect(order()).toEqual(["🎉", "🔥", "❤️", "👍", "😂", "🙏"].map((emoji) => `React with ${emoji}`));
  });

  it("falls back to the defaults when what the phone saved can't be read", async () => {
    await show(createReactionUsage(memory({ "two42.reactions.ann": "not what was saved" })));
    expect(order()).toHaveLength(6);
    expect(order()[0]).toBe("React with ❤️");
  });

  it("shows the emoji others used after the six, with their counts", async () => {
    await show(createReactionUsage(memory()), [
      { emoji: "🥳", count: 2, mine: false, names: ["Ava Sampleton", "Noah Sampleton"] },
      { emoji: "👍", count: 1, mine: true, names: ["You"] },
    ]);
    expect(order()).toEqual([
      "React with ❤️",
      "👍 1, remove your reaction",
      "React with 😂",
      "React with 🙏",
      "React with 😮",
      "React with 😢",
      "🥳 2, add your reaction",
    ]);
  });

  it("counts a reaction that was added and saved, on this phone only", async () => {
    const storage = memory();
    await show(createReactionUsage(storage));
    await fireEvent.press(screen.getByLabelText("React with 🙏"));
    expect(onToggle).toHaveBeenCalledWith("🙏");
    await waitFor(() => expect(JSON.parse(storage.values["two42.reactions.ann"])[0].slice(0, 2)).toEqual(["🙏", 1]));
  });

  it("holds still after a reaction; the new order shows the next time the row is shown", async () => {
    const usage = createReactionUsage(memory());
    await show(usage);
    await fireEvent.press(screen.getByLabelText("React with 🙏"));
    await waitFor(() => expect(usage.held("ann")?.[0]).toBe("🙏"));
    expect(order()[0]).toBe("React with ❤️");
    await screen.unmount();
    await show(usage);
    expect(order()[0]).toBe("React with 🙏");
  });

  it("counts nothing when the reaction is refused, or when one is taken back", async () => {
    const storage = memory();
    onToggle.mockResolvedValueOnce({ ok: false, message: "Couldn't add your reaction. Try again." });
    await show(createReactionUsage(storage), [{ emoji: "👍", count: 1, mine: true, names: ["You"] }]);
    await fireEvent.press(screen.getByLabelText("React with 🙏"));
    await fireEvent.press(screen.getByLabelText("👍 1, remove your reaction"));
    await waitFor(() => expect(onToggle).toHaveBeenCalledTimes(2));
    expect(storage.values).toEqual({});
  });

  it("opens the picker from +, and counts the emoji chosen there", async () => {
    const storage = memory();
    await show(createReactionUsage(storage));
    expect(screen.queryByLabelText("Search emoji")).toBeNull();
    await fireEvent.press(screen.getByLabelText("React with another emoji"));
    await fireEvent.press(await screen.findByLabelText("party popper"));
    expect(onToggle).toHaveBeenCalledWith("🎉");
    await waitFor(() => expect(screen.queryByLabelText("Search emoji")).toBeNull());
    await waitFor(() => expect(JSON.parse(storage.values["two42.reactions.ann"])[0].slice(0, 2)).toEqual(["🎉", 1]));
  });

  it("leaves a reaction the viewer already has when it is chosen again in the picker", async () => {
    const storage = memory();
    await show(createReactionUsage(storage), [{ emoji: "🥳", count: 1, mine: true, names: ["You"] }]);
    await fireEvent.press(screen.getByLabelText("React with another emoji"));
    await fireEvent.press(await screen.findByLabelText("partying face"));
    await waitFor(() => expect(screen.queryByLabelText("Search emoji")).toBeNull());
    expect(onToggle).not.toHaveBeenCalled();
    expect(storage.values).toEqual({});
  });

  it("keeps the skin tone chosen in the picker, and counts the exact emoji chosen in it", async () => {
    const storage = memory();
    await show(createReactionUsage(storage));
    await fireEvent.press(screen.getByLabelText("React with another emoji"));
    await fireEvent.press(await screen.findByLabelText("Medium-dark skin tone"));
    await fireEvent.press(screen.getByLabelText("raising hands: medium-dark skin tone"));
    expect(onToggle).toHaveBeenCalledWith("🙌🏾");
    await waitFor(() => expect(JSON.parse(storage.values["two42.reactions.ann"])[0].slice(0, 2)).toEqual(["🙌🏾", 1]));
    expect(storage.values["two42.reactions.skinTone.ann"]).toBe("4");

    await screen.unmount();
    await show(createReactionUsage(storage));
    await fireEvent.press(screen.getByLabelText("React with another emoji"));
    expect((await screen.findByLabelText("Medium-dark skin tone")).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText("raising hands: medium-dark skin tone")).toBeTruthy();
  });

  it("has no field for typing an emoji", async () => {
    await show(createReactionUsage(memory()));
    await fireEvent.press(screen.getByLabelText("React with another emoji"));
    expect(await screen.findByLabelText("Search emoji")).toBeTruthy();
    expect(screen.queryByLabelText("Emoji")).toBeNull();
    expect(screen.queryByTestId("reaction-input")).toBeNull();
  });
});
