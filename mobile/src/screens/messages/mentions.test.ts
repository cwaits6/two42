import type { ChatPerson } from "@/data/messages/types";

import { insertMention, mentionedIds, mentionQuery, mentionRuns, mentionSuggestions } from "./mentions";

const person = (id: string, name: string, deleted = false): ChatPerson => ({ id, name, firstName: name.split(" ")[0], photo: null, deleted });
const ann = person("ann", "Ann");
const annLee = person("annlee", "Ann Lee");
const bo = person("bo", "Bo Reyes");
const gone = person("gone", "Deleted member", true);
const people = [ann, annLee, bo, gone];

describe("mentionQuery", () => {
  it("opens at an @ that starts the text or follows a space", () => {
    expect(mentionQuery("@an", 3)).toEqual({ start: 0, query: "an" });
    expect(mentionQuery("hi @", 4)).toEqual({ start: 3, query: "" });
    expect(mentionQuery("hi @Bo Re", 9)).toEqual({ start: 3, query: "Bo Re" });
  });

  it("stays closed inside a word, with no @, and past a line break", () => {
    expect(mentionQuery("mail@an", 7)).toBeNull();
    expect(mentionQuery("hello", 5)).toBeNull();
    expect(mentionQuery("@an\nmore", 8)).toBeNull();
  });

  it("reads only what is before the caret", () => {
    expect(mentionQuery("@an later", 3)).toEqual({ start: 0, query: "an" });
  });
});

describe("mentionSuggestions", () => {
  it("offers everyone but a deleted member for a bare @", () => {
    expect(mentionSuggestions(people, "").map((p) => p.id)).toEqual(["ann", "annlee", "bo"]);
  });

  it("matches the start of the name or of any word in it, whatever the case", () => {
    expect(mentionSuggestions(people, "rey").map((p) => p.id)).toEqual(["bo"]);
    expect(mentionSuggestions(people, "AN").map((p) => p.id)).toEqual(["ann", "annlee"]);
    expect(mentionSuggestions(people, "zz")).toEqual([]);
  });
});

describe("insertMention", () => {
  it("replaces the open @-word with the name and a space, keeping what follows", () => {
    expect(insertMention("hi @bo there", 6, { start: 3, query: "bo" }, bo)).toEqual({ text: "hi @Bo Reyes  there", caret: 13 });
  });
});

describe("mentionRuns", () => {
  it("cuts the text at each listed person's @name, the longest name first", () => {
    expect(mentionRuns("Thanks @Ann Lee and @Ann!", people)).toEqual([
      { text: "Thanks ", mention: false },
      { text: "@Ann Lee", mention: true },
      { text: " and ", mention: false },
      { text: "@Ann", mention: true },
      { text: "!", mention: false },
    ]);
  });

  it("leaves an @ that names nobody as plain text", () => {
    expect(mentionRuns("see you @ noon", people)).toEqual([{ text: "see you @ noon", mention: false }]);
  });
});

describe("mentionedIds", () => {
  it("lists only the people the text still names", () => {
    expect(mentionedIds("@Bo Reyes and @Ann Lee", people)).toEqual(["annlee", "bo"]);
    expect(mentionedIds("@Bo Rey", people)).toEqual([]);
  });
});
