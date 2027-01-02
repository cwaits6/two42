import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { Platform, StyleSheet, TextInput } from "react-native";

import { showActionSheet } from "@/ui/actionSheet";

import { documentContent, openDocument } from "./contentDocument";
import { ContentEditor, LINK_UNSAFE, type ContentEditorHandle } from "./ContentEditor";

jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));
const mockStacked = jest.fn(() => false);
jest.mock("@/ui/AdaptiveRow", () => ({ useStacked: () => mockStacked() }));

// The library's stand-in for a text box has no setSelection.
const setSelection = jest.fn();
(TextInput as unknown as { prototype: { setSelection: unknown } }).prototype.setSelection = setSelection;

const editor = createRef<ContentEditorHandle>();
const open = (html: string) => render(<ContentEditor ref={editor} initial={openDocument(html)} editable />);
const box = (n = 1) => screen.getByTestId(n === 1 ? "announcement-content" : `announcement-content-${n}`);
const select = async (n: number, start: number, end = start) => {
  await fireEvent(box(n), "focus");
  await fireEvent(box(n), "selectionChange", { nativeEvent: { selection: { start, end } } });
};
const press = (name: string) => fireEvent.press(screen.getByLabelText(name));
const control = (name: string) => screen.getByLabelText(name).props.accessibilityState as { disabled?: boolean; selected?: boolean };
const pick = async (name: string) => {
  await fireEvent.press(screen.getByTestId("format-kind"));
  const [{ options }, choose] = jest.mocked(showActionSheet).mock.lastCall!;
  await act(async () => choose(options.indexOf(name)));
};
type Stored = { type: string; props?: object; content: { type: string; text?: string; href?: string; styles?: object; content?: Stored["content"] }[]; children: Stored[] };
const saved = () => JSON.parse(documentContent(editor.current!.finish()!)) as Stored[];

const texts = () => saved().map(({ content }) => content[0]?.text) as string[];
const enter = (from = box(), timeStamp = 0) => fireEvent(from, "submitEditing", { nativeEvent: {}, timeStamp });
const pressBackspace = (n = 1) => fireEvent(box(n), "keyPress", { nativeEvent: { key: "Backspace" } });
/** Longer than a key and the change it makes are apart. */
const later = () => act(async () => jest.advanceTimersByTime(50));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockStacked.mockReturnValue(false);
});

afterEach(() => jest.useRealTimers());

it("has every control by its name, and the cursor's block on the first", async () => {
  await open("<p>one</p>");
  for (const name of ["Paragraph", "Bold", "Italic", "Create link", "Remove link", "Outdent", "Indent"]) {
    expect(screen.getByLabelText(name).props.accessibilityRole).toBe("button");
  }
  await fireEvent.press(screen.getByTestId("format-kind"));
  expect(jest.mocked(showActionSheet).mock.lastCall![0].options).toEqual([
    "Paragraph", "Heading 2", "Heading 3", "Bullet List", "Numbered List", "Quote", "Cancel",
  ]);
});

it.each([
  ["Heading 2", "heading", { level: 2 }],
  ["Heading 3", "heading", { level: 3 }],
  ["Bullet List", "bulletListItem", undefined],
  ["Numbered List", "numberedListItem", undefined],
  ["Quote", "quote", undefined],
])("makes a %s and takes it back", async (name, type, props) => {
  await open("<p>one</p>");
  await pick(name);
  expect(screen.getByLabelText(name)).toBeTruthy();
  expect(box().props.accessibilityLabel).toBe(`Content, ${name}`);
  expect(saved()).toEqual([{ type, ...(props && { props }), content: [{ type: "text", text: "one", styles: {} }], children: [] }]);
  await pick("Cancel");
  expect(saved()[0].type).toBe(type);
  await pick("Paragraph");
  expect(saved()[0].type).toBe("paragraph");
});

it.each([["Bold", "bold"], ["Italic", "italic"]])("turns %s on and off for selected text, which stays selected", async (name, style) => {
  await open("<p>one two</p>");
  await select(1, 4, 7);
  expect(control(name).selected).toBe(false);
  await press(name);
  expect(control(name).selected).toBe(true);
  expect(saved()[0].content).toEqual([{ type: "text", text: "one ", styles: {} }, { type: "text", text: "two", styles: { [style]: true } }]);
  expect(setSelection).toHaveBeenLastCalledWith(4, 7);
  await press(name);
  expect(saved()[0].content).toHaveLength(1);
});

it("turns bold on for what is typed next, and forgets it once the cursor moves away and back", async () => {
  await open("<p>one</p>");
  await select(1, 3);
  await press("Bold");
  expect(control("Bold").selected).toBe(true);
  // Android reports the cursor typing leaves before the typing.
  await fireEvent(box(), "selectionChange", { nativeEvent: { selection: { start: 4, end: 4 } } });
  await fireEvent.changeText(box(), "one!");
  expect(saved()[0].content[1]).toEqual({ type: "text", text: "!", styles: { bold: true } });

  await press("Bold");
  expect(control("Bold").selected).toBe(false);
  await select(1, 0);
  await select(1, 4);
  expect(control("Bold").selected).toBe(true);
});

it("makes a link of selected text only, then edits and removes it", async () => {
  await open("<p>see the map</p>");
  await select(1, 8);
  expect(control("Create link").disabled).toBe(true);
  expect(control("Remove link").disabled).toBe(true);
  await select(1, 8, 11);
  expect(control("Create link").disabled).toBe(false);
  await press("Create link");
  await fireEvent.changeText(screen.getByLabelText("Link address"), " HTTPS://example.test/map ");
  await fireEvent.press(screen.getByTestId("link-confirm"));
  expect(screen.queryByLabelText("Link address")).toBeNull();
  expect(saved()[0].content[1]).toMatchObject({ type: "link", href: "HTTPS://example.test/map" });

  await select(1, 9);
  await press("Edit link");
  expect(screen.getByLabelText("Link address").props.value).toBe("HTTPS://example.test/map");
  await fireEvent.changeText(screen.getByLabelText("Link address"), "tel:5550100");
  await fireEvent(screen.getByLabelText("Link address"), "submitEditing", { nativeEvent: {} });
  expect(saved()[0].content[1]).toMatchObject({ href: "tel:5550100" });

  await press("Remove link");
  expect(saved()[0].content).toEqual([{ type: "text", text: "see the map", styles: {} }]);
});

it.each(["example.com", "javascript:alert(1)", "ftp://example.test", "", "  "])("refuses the address %p, keeps what was typed and adds no link", async (address) => {
  await open("<p>map</p>");
  await select(1, 0, 3);
  await press("Create link");
  await fireEvent.changeText(screen.getByLabelText("Link address"), address);
  await fireEvent.press(screen.getByTestId("link-confirm"));
  expect(screen.getByRole("alert")).toHaveTextContent(LINK_UNSAFE);
  expect(screen.getByLabelText("Link address").props.value).toBe(address);
  await fireEvent.press(screen.getByTestId("link-cancel"));
  expect(saved()[0].content).toEqual([{ type: "text", text: "map", styles: {} }]);
});

it("keeps a tap that misses its controls, so the keyboard stays open", async () => {
  await open("<p>see the map</p>");
  expect(screen.getByTestId("format-controls").props.onStartShouldSetResponder()).toBe(true);
  await select(1, 8, 11);
  await press("Create link");
  expect(screen.getByTestId("link-panel").props.onStartShouldSetResponder()).toBe(true);
});

it("keeps an unsafe link already there until it is edited or removed", async () => {
  await open('<p>old <a href="example.com">site</a></p>');
  await select(1, 6);
  await press("Edit link");
  // Only looked at, so it stops nothing.
  expect(saved()[0].content[1]).toMatchObject({ type: "link", href: "example.com" });
  await fireEvent.changeText(screen.getByLabelText("Link address"), "example.org");
  await act(async () => expect(editor.current!.finish()).toBeNull());
  expect(screen.getByText(LINK_UNSAFE)).toBeTruthy();
});

it("nests a list item and moves it back out", async () => {
  await open("<ul><li>a</li><li>b</li></ul>");
  await select(1, 0);
  expect([control("Indent").disabled, control("Outdent").disabled]).toEqual([true, true]);
  await select(2, 0);
  await press("Indent");
  expect(saved()).toMatchObject([{ children: [{ type: "bulletListItem" }] }]);
  expect([control("Indent").disabled, control("Outdent").disabled]).toEqual([true, false]);
  await press("Outdent");
  expect(saved()).toHaveLength(2);
});

it("starts the next block on Enter and joins it back on Backspace at its start", async () => {
  await open("<ul><li>ab</li></ul>");
  await select(1, 1);
  await enter();
  expect(saved().map(({ content }) => content[0].text)).toEqual(["a", "b"]);
  const backspace = async (n = 2) => {
    await pressBackspace(n);
    await later();
  };
  await backspace();
  expect(saved().map(({ type }) => type)).toEqual(["bulletListItem", "paragraph"]);
  await backspace();
  expect(saved()).toHaveLength(1);
  expect(setSelection).toHaveBeenLastCalledWith(1, 1);
  await backspace(1);
  expect(saved()).toHaveLength(1);
});

it("puts what is typed before the next block has focus in that block", async () => {
  await open("<p>Hello world</p>");
  await select(1, 5);
  const old = box();
  await enter();
  await fireEvent.changeText(old, "Hellox world");
  expect(texts()).toEqual(["Hello", "x world"]);
  expect(setSelection).toHaveBeenLastCalledWith(1, 1);
  await fireEvent(box(2), "focus");
  await fireEvent.changeText(box(), "Hello!");
  expect(texts()).toEqual(["Hello!", "x world"]);
});

it("takes a second Enter before the next block has focus", async () => {
  await open("<p>ab</p>");
  await select(1, 1);
  const old = box();
  await enter();
  await enter(old);
  expect(texts()).toEqual(["a", undefined, "b"]);
});

it("takes an Enter key Android reports going down and coming up as one", async () => {
  const android = jest.replaceProperty(Platform, "OS", "android");
  await open("<p>ab</p>");
  await select(1, 1);
  const old = box();
  await enter(old, 1000);
  await enter(old, 1010);
  expect(texts()).toEqual(["a", "b"]);
  await enter(old, 1300);
  expect(texts()).toEqual(["a", undefined, "b"]);
  android.restore();
});

it("leaves a list, and no more, on one Enter key on Android", async () => {
  const android = jest.replaceProperty(Platform, "OS", "android");
  await open("");
  await pick("Bullet List");
  await enter(box(), 1000);
  await enter(box(), 1010);
  expect(screen.getByLabelText("Paragraph")).toBeTruthy();
  expect(screen.queryByTestId("announcement-content-2")).toBeNull();
  android.restore();
});

it("deletes forward at a block's start without changing the block, though an iPad calls the key Backspace", async () => {
  await open("<p>a</p><h2>bcd</h2>");
  await select(2, 0);
  await pressBackspace(2);
  await fireEvent.changeText(box(2), "cd");
  await later();
  expect(saved()).toMatchObject([{ type: "paragraph" }, { type: "heading", content: [{ text: "cd" }] }]);
});

it("acts on a Backspace at once when typing or a save follows it", async () => {
  await open("<p>a</p><h2>b</h2>");
  await select(2, 0);
  await pressBackspace(2);
  await fireEvent.changeText(box(2), "xb");
  expect(saved()).toMatchObject([{ type: "paragraph" }, { type: "paragraph", content: [{ text: "xb" }] }]);
  await select(2, 0);
  await pressBackspace(2);
  let content: string[] = [];
  await act(async () => void (content = texts()));
  expect(content).toEqual(["axb"]);
});

it("ignores a Backspace Android reports just after the letter it deleted", async () => {
  const android = jest.replaceProperty(Platform, "OS", "android");
  await open("<h2>ab</h2>");
  await select(1, 1);
  await fireEvent(box(), "selectionChange", { nativeEvent: { selection: { start: 0, end: 0 } } });
  await fireEvent.changeText(box(), "b");
  await pressBackspace();
  expect(saved()).toMatchObject([{ type: "heading", content: [{ text: "b" }] }]);
  await later();
  await pressBackspace();
  expect(saved()).toMatchObject([{ type: "paragraph", content: [{ text: "b" }] }]);
  android.restore();
});

it("shows styled text, and numbers from where the list starts", async () => {
  await open('<ol start="3"><li>a <b>b</b></li><li>c</li></ol>');
  expect(screen.getByText("3.")).toBeTruthy();
  expect(screen.getByText("4.")).toBeTruthy();
  expect(box()).toHaveTextContent("a b");
});

it.each([[false, 1], [true, 2]])("keeps the six buttons in an even grid (large text: %s)", async (stacked, rows) => {
  mockStacked.mockReturnValue(stacked);
  await open("<p>a</p>");
  const names = ["Bold", "Italic", "Create link", "Remove link", "Outdent", "Indent"];
  const parents = names.map((name) => screen.getByLabelText(name).parent);
  const held = [...new Set(parents)];
  expect(held).toHaveLength(rows);
  for (const row of held) expect(parents.filter((parent) => parent === row)).toHaveLength(6 / rows);
  for (const name of names) expect(StyleSheet.flatten(screen.getByLabelText(name).props.style).minHeight).toBeGreaterThanOrEqual(44);
});

it("locks the content and its controls while the form saves", async () => {
  await render(<ContentEditor ref={editor} initial={openDocument("<p>a</p>")} editable={false} />);
  expect(box().props.editable).toBe(false);
  for (const name of ["Paragraph", "Bold", "Italic"]) expect(control(name).disabled).toBe(true);
});
