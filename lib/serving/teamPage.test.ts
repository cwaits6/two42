import { describe, expect, it } from "vitest";
import { aboutProblem, linkAddress, linkFailure, linkProblem, movedOrder, pdfFailure, titleProblem } from "./teamPage";

describe("the limits", () => {
  it("takes 5,000 characters of About, an emoji as one, and not 5,001", () => {
    expect(aboutProblem("")).toBeNull();
    expect(aboutProblem("🙂".repeat(5000))).toBeNull();
    expect(aboutProblem(`  ${"a".repeat(5000)}\n`)).toBeNull();
    expect(aboutProblem("a".repeat(5001))).toBe("About can be up to 5,000 characters.");
  });

  it("takes a title of 1 to 80 characters", () => {
    expect(titleProblem("a")).toBeNull();
    expect(titleProblem("🙂".repeat(80))).toBeNull();
    expect(titleProblem("a".repeat(81))).toBe("Title can be up to 80 characters.");
    expect(titleProblem("  ")).toBe("Title is required.");
  });

  it("takes an https link of up to 2,048 characters", () => {
    const start = "https://a.test/";
    expect(linkProblem(` ${start} `)).toBeNull();
    expect(linkProblem(start + "a".repeat(2048 - start.length))).toBeNull();
    expect(linkProblem(start + "a".repeat(2049 - start.length))).toBe("Link can be up to 2,048 characters.");
  });

  it("takes a scheme typed with capitals, and saves it in lower case", () => {
    expect(linkProblem("HTTPS://a.test/X")).toBeNull();
    expect(linkAddress(" Https://a.test/X ")).toBe("https://a.test/X");
  });

  it.each(["", "http://a.test", "a.test", "javascript:alert(1)", "https://", "https:///a", "https://a b"])("refuses the link %j", (link) => {
    expect(linkProblem(link)).toBe("Enter a link that starts with https://.");
  });
});

describe("what a refusal says", () => {
  const full = "A team can have up to 10 files and links. Delete one to add another.";
  it("names the limit of 10, and otherwise that it was not added", () => {
    expect(linkFailure({ code: "TP002" })).toBe(full);
    expect(linkFailure({ code: "TP001" })).toBe("Couldn't add the link. Try again.");
    expect(pdfFailure(409)).toBe(full);
    expect(pdfFailure(422)).toBe("Choose a PDF.");
    expect(pdfFailure(500)).toBe("Couldn't add the PDF. Try again.");
    expect(pdfFailure(null)).toBe("Couldn't add the PDF. Try again.");
  });
});

describe("movedOrder", () => {
  it("moves one item a place, and keeps the order at either end or for an item that is gone", () => {
    const ids = ["a", "b", "c"];
    expect(movedOrder(ids, "b", -1)).toEqual(["b", "a", "c"]);
    expect(movedOrder(ids, "b", 1)).toEqual(["a", "c", "b"]);
    expect(movedOrder(ids, "a", -1)).toEqual(ids);
    expect(movedOrder(ids, "c", 1)).toEqual(ids);
    expect(movedOrder(ids, "x", 1)).toEqual(ids);
  });
});
