// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { REPLY_BY_REMINDER_HELP } from "@/lib/events/reminders";

vi.mock("@/components/ui/select", () => import("@/components/ui/select.mock"));
const { ReminderField } = await import("./ReminderField");

const GROUP_OFF = "Event reminders are off for this group.";
const render = (props: { value?: number; groupOff?: boolean; hasReplyBy?: boolean }) => {
  const box = document.createElement("div");
  box.innerHTML = renderToStaticMarkup(
    createElement(ReminderField, { value: 2, onChange: () => {}, groupOff: false, hasReplyBy: false, ...props }),
  );
  return box.querySelector("#reminder_days_before-help")?.textContent ?? null;
};

describe("ReminderField", () => {
  it("says what the choice counts back from only when there is a reply-by date to ask before", () => {
    expect(render({ hasReplyBy: true })).toBe(REPLY_BY_REMINDER_HELP);
    expect(render({ hasReplyBy: false })).toBeNull();
    expect(render({ hasReplyBy: true, value: 0 })).toBeNull();
    expect(render({ hasReplyBy: true, groupOff: true })).toBe(GROUP_OFF);
  });
});
