import { describe, expect, it } from "vitest";
import { webLinks } from "./webLinks";

const hrefs = (text: string) => webLinks(text).flatMap((part) => (part.href ? [part.href] : []));

describe("webLinks", () => {
  it.each([
    ["See https://a.test/x?y=1#z now", ["https://a.test/x?y=1#z"]],
    ["http://a.test and www.b.test", ["http://a.test", "https://www.b.test"]],
    ["End of a sentence: https://a.test/x.", ["https://a.test/x"]],
    ["(https://a.test/x), “https://b.test”!", ["https://a.test/x", "https://b.test"]],
    ["https://en.example.test/wiki/Acts_(book)", ["https://en.example.test/wiki/Acts_(book)"]],
    ["(see https://en.example.test/Acts_(book))", ["https://en.example.test/Acts_(book)"]],
    ["HTTPS://A.test/X", ["https://A.test/X"]],
    ["Http://a.test", ["http://a.test"]],
    ["https://[2001:db8::1]", ["https://[2001:db8::1]"]],
    ["[see https://[2001:db8::1]].", ["https://[2001:db8::1]"]],
    ["[https://a.test/x]", ["https://a.test/x"]],
  ])("finds the addresses in %s", (text, found) => {
    expect(hrefs(text)).toEqual(found);
  });

  it.each(["", "No address here.", "javascript:alert(1)", "data:text/html,x", "https://", "www.", "http://...", "me@example.test"])(
    "finds none in %j",
    (text) => {
      expect(hrefs(text)).toEqual([]);
    },
  );

  it("shows an address as it was typed", () => {
    expect(webLinks("Https://A.test")).toEqual([{ text: "Https://A.test", href: "https://A.test" }]);
  });

  it("loses no character, paragraphs included", () => {
    const text = "One https://a.test.\n\nTwo (www.b.test)\n";
    expect(webLinks(text).map((part) => part.text).join("")).toBe(text);
  });
});
