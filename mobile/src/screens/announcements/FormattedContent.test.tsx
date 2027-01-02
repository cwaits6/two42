import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { fonts } from "@/theme/tokens";

import { FormattedContent } from "./FormattedContent";
import { openLink } from "./openLink";

jest.mock("./openLink", () => ({ openLink: jest.fn() }));

const t = (text: string, styles: object = {}) => ({ type: "text", text, styles });
const link = (href: string, ...content: object[]) => ({ type: "link", href, content });
const BLOCKS = JSON.stringify([
  { type: "heading", props: { level: 2 }, content: [t("Big")] },
  { type: "heading", props: { level: 3 }, content: [t("Small")] },
  { type: "paragraph", content: [t("plain "), t("strong", { bold: true }), t("slanted", { italic: true }), t("both", { bold: true, italic: true })] },
  { type: "paragraph", content: [] },
  {
    type: "bulletListItem",
    content: [t("one")],
    children: [{ type: "numberedListItem", props: { start: 4 }, content: [t("four")] }, { type: "numberedListItem", content: [t("five")] }],
  },
  { type: "quote", content: [t("said")] },
  { type: "paragraph", content: [link("https://example.test", t("a "), t("map", { bold: true }))] },
  { type: "paragraph", content: [] },
]);
const HTML =
  '<h1>Big</h1><h5>Small</h5><p>plain <b>strong</b><i>slanted</i><b><i>both</i></b></p><p><br></p><ul><li>one<ol start="4"><li>four</li><li>five</li></ol></li></ul>' +
  '<blockquote>said</blockquote><p><a href="https://example.test">a <b>map</b></a></p>';

const styleOf = (words: string) => StyleSheet.flatten(screen.getByText(words).props.style) as Record<string, unknown>;

describe.each([["the website's editor", BLOCKS], ["an older post's HTML", HTML]])("content from %s", (_name, content) => {
  beforeEach(async () => {
    await render(<FormattedContent content={content} />);
  });

  it("shows both heading sizes, bold, italic and a quote", () => {
    const [big, small] = screen.getAllByRole("header").map((h) => (StyleSheet.flatten(h.props.style) as { fontSize: number }).fontSize);
    expect(big).toBeGreaterThan(small);
    expect(styleOf("strong").fontFamily).toBe(fonts.semibold);
    expect(styleOf("slanted").fontFamily).toBe(fonts.italic);
    expect(styleOf("both").fontFamily).toBe(fonts.semiboldItalic);
    expect(styleOf("said").fontFamily).toBe(fonts.italic);
  });

  it("shows bullets, and numbers from where the list starts", () => {
    expect(screen.getAllByText(/^(?:•|\d+\.)$/).map((marker) => marker.props.children)).toEqual(["•", "4.", "5."]);
  });

  it("opens a tapped link, named by all its words", async () => {
    expect(screen.getAllByRole("link")).toHaveLength(2);
    await fireEvent.press(screen.getByText("map"));
    expect(openLink).toHaveBeenCalledWith("https://example.test", "a map");
  });
});

it.each(["http://a.test", "HTTPS://a.test", "mailto:a@a.test", "Tel:1"])("links %s", async (href) => {
  await render(<FormattedContent content={JSON.stringify([{ type: "paragraph", content: [link(href, t("words"))] }])} />);
  expect(screen.getByRole("link")).toHaveTextContent("words");
});

it.each(["javascript:alert(1)", "ftp://a.test", "example.com", "", " https://a.test"])("shows a link to %p as its words alone", async (href) => {
  await render(<FormattedContent content={JSON.stringify([{ type: "paragraph", content: [link(href, t("words", { bold: true }))] }])} />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(styleOf("words")).toEqual({ fontFamily: fonts.semibold });
  expect(screen.getByText("words").props.onPress).toBeUndefined();
});
