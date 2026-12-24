import { describe, expect, it } from "vitest";
import { chatColumn, chatShown, type EventChatForm } from "./chat";

const FORM: EventChatForm = { messagesOn: true, asks: true, repeats: false, oneDate: false, showsNames: true };

describe("chatShown", () => {
  it("shows on an event that asks for RSVPs, doesn't repeat and is in a church with Messages on", () => {
    expect(chatShown(FORM)).toBe(true);
    expect(chatShown({ ...FORM, showsNames: false })).toBe(true);
  });

  it.each([{ messagesOn: false }, { asks: false }, { repeats: true }, { oneDate: true }])("is hidden with %o", (off) => {
    expect(chatShown({ ...FORM, ...off })).toBe(false);
  });
});

describe("chatColumn", () => {
  it("saves the choice", () => {
    expect(chatColumn(true, FORM)).toEqual({ chat_enabled: true });
    expect(chatColumn(false, FORM)).toEqual({ chat_enabled: false });
  });

  it.each([{ messagesOn: false }, { asks: false }, { repeats: true }, { oneDate: true }, { showsNames: false }])(
    "leaves a choice that is on alone with %o",
    (off) => {
      expect(chatColumn(true, { ...FORM, ...off })).toEqual({});
    },
  );

  it.each([{ asks: false }, { showsNames: false }])("saves the chat turned off with %o", (off) => {
    expect(chatColumn(false, { ...FORM, ...off })).toEqual({ chat_enabled: false });
  });

  it.each([{ messagesOn: false }, { repeats: true }, { oneDate: true }])("writes nothing for off with %o", (off) => {
    expect(chatColumn(false, { ...FORM, ...off })).toEqual({});
  });
});
