import { fireEvent, render, screen } from "@testing-library/react-native";

import { EmojiPicker } from "./EmojiPicker";
import type { EmojiCategory, SkinTone } from "./emojiList";

const one = (emoji: string, name: string, tags = "") => ({ emoji, name, search: `${name} ${tags}`.toLowerCase() });

const categories: EmojiCategory[] = [
  {
    key: "smileys-emotion",
    name: "Smileys & emotion",
    icon: "😀",
    emoji: [one("😀", "grinning face", "happy"), one("❤️", "red heart", "love")],
  },
  { key: "activities", name: "Activities", icon: "⚽", emoji: [one("🎉", "party popper", "celebrate"), one("⚽", "soccer ball")] },
  {
    key: "people-body",
    name: "People & body",
    icon: "👋",
    emoji: [
      {
        ...one("👍", "thumbs up", "yes"),
        skins: {
          1: { emoji: "👍🏻", name: "thumbs up: light skin tone" },
          3: { emoji: "👍🏽", name: "thumbs up: medium skin tone" },
        },
      },
    ],
  },
];

const onSelect = jest.fn();
const onClose = jest.fn();
const onSkinToneChange = jest.fn();

async function open(load: () => Promise<EmojiCategory[]> = async () => categories, skinTone: SkinTone = 0) {
  await render(
    <EmojiPicker
      open
      onClose={onClose}
      onSelect={onSelect}
      skinTone={skinTone}
      onSkinToneChange={onSkinToneChange}
      load={load}
    />,
  );
}

const flat = (style: unknown) => Object.assign({}, ...[style].flat(4).filter(Boolean));

beforeEach(() => jest.clearAllMocks());

describe("EmojiPicker", () => {
  it("shows nothing until it is opened", async () => {
    await render(
      <EmojiPicker
        open={false}
        onClose={onClose}
        onSelect={onSelect}
        skinTone={0}
        onSkinToneChange={onSkinToneChange}
        load={async () => categories}
      />,
    );
    expect(screen.queryByText("React with an emoji")).toBeNull();
    expect(screen.queryByLabelText("Search emoji")).toBeNull();
  });

  it("opens on the first category, with a button for each category named for it", async () => {
    await open();
    expect(await screen.findByLabelText("grinning face")).toBeTruthy();
    expect(screen.getByLabelText("Smileys & emotion").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText("Activities").props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.queryByLabelText("party popper")).toBeNull();
  });

  it("shows another category's emoji when its button is pressed", async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText("Activities"));
    expect(screen.getByLabelText("party popper")).toBeTruthy();
    expect(screen.queryByLabelText("grinning face")).toBeNull();
    expect(screen.getByLabelText("Activities").props.accessibilityState).toMatchObject({ selected: true });
  });

  it("draws each emoji as the phone's own glyph, labelled with its name", async () => {
    await open();
    const cell = await screen.findByLabelText("red heart");
    expect(cell.props.accessibilityRole).toBe("button");
    expect(screen.getByText("❤️")).toBeTruthy();
  });

  it("searches every category by name and by keyword", async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText("Search emoji"), "Party");
    expect(screen.getByLabelText("party popper")).toBeTruthy();
    expect(screen.queryByLabelText("grinning face")).toBeNull();
    expect(screen.queryByLabelText("Activities")).toBeNull();

    await fireEvent.changeText(screen.getByLabelText("Search emoji"), "love");
    expect(screen.getByLabelText("red heart")).toBeTruthy();
    expect(screen.queryByLabelText("party popper")).toBeNull();
  });

  it("says so when no emoji matches the search", async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText("Search emoji"), "zzzz");
    expect(screen.getByText("No emoji found.")).toBeTruthy();
  });

  it("hands back the emoji that is pressed", async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText("red heart"));
    expect(onSelect).toHaveBeenCalledWith("❤️");
  });

  it("offers the default skin tone and five others, each named for VoiceOver, the chosen one selected", async () => {
    await open(undefined, 3);
    const names = [
      "Default skin tone",
      "Light skin tone",
      "Medium-light skin tone",
      "Medium skin tone",
      "Medium-dark skin tone",
      "Dark skin tone",
    ];
    for (const name of names) {
      const button = await screen.findByLabelText(name);
      expect(button.props.accessibilityState).toMatchObject({ selected: name === "Medium skin tone" });
      const style = flat(button.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(style.minWidth).toBeGreaterThanOrEqual(44);
    }
    await fireEvent.press(screen.getByLabelText("Dark skin tone"));
    expect(onSkinToneChange).toHaveBeenCalledWith(5);
  });

  it("shows and hands back each emoji in the chosen tone, browsing and searching, and the rest as they are", async () => {
    await open(undefined, 3);
    await fireEvent.press(await screen.findByLabelText("People & body"));
    await fireEvent.press(screen.getByLabelText("thumbs up: medium skin tone"));
    expect(onSelect).toHaveBeenLastCalledWith("👍🏽");

    await fireEvent.changeText(screen.getByLabelText("Search emoji"), "thumbs");
    expect(screen.getByText("👍🏽")).toBeTruthy();
    expect(screen.queryByText("👍")).toBeNull();

    await fireEvent.changeText(screen.getByLabelText("Search emoji"), "party");
    await fireEvent.press(screen.getByLabelText("party popper"));
    expect(onSelect).toHaveBeenLastCalledWith("🎉");
  });

  it("falls back to the plain emoji when it has no variant in the chosen tone", async () => {
    await open(undefined, 5);
    await fireEvent.press(await screen.findByLabelText("People & body"));
    await fireEvent.press(screen.getByLabelText("thumbs up"));
    expect(onSelect).toHaveBeenLastCalledWith("👍");
  });

  it("closes from its Close button", async () => {
    await open();
    await fireEvent.press(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("gives every emoji and every category button a touch target of at least 44 points", async () => {
    await open();
    for (const label of ["grinning face", "red heart"]) {
      const style = flat((await screen.findByLabelText(label)).props.style);
      expect(style.width).toBeGreaterThanOrEqual(44);
      expect(style.height).toBeGreaterThanOrEqual(44);
    }
    const category = flat(screen.getByLabelText("Activities").props.style);
    expect(category.minHeight).toBeGreaterThanOrEqual(44);
    expect(category.minWidth).toBeGreaterThanOrEqual(44);
  });

  it("says the list couldn't load, and reads it again on Try again", async () => {
    const load = jest.fn<Promise<EmojiCategory[]>, []>().mockRejectedValueOnce(new Error("no bundle")).mockResolvedValue(categories);
    await open(load);
    expect(await screen.findByText("The emoji list couldn’t load.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByLabelText("grinning face")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
