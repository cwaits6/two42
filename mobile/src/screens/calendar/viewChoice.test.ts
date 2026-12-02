import type { KeyValueStorage } from "@/groups/activeGroup";

import { createCalendarViewChoice } from "./viewChoice";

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

describe("the calendar's saved view", () => {
  it("opens on List until a view is picked", async () => {
    expect(await createCalendarViewChoice(memory()).load()).toBe("list");
  });

  it("opens on the last view picked, after a relaunch", async () => {
    const storage = memory();
    await createCalendarViewChoice(storage).save("month");
    expect(await createCalendarViewChoice(storage).load()).toBe("month");
  });

  it("falls back to List for a saved value it does not know", async () => {
    expect(await createCalendarViewChoice(memory({ "two42.calendarView": "day" })).load()).toBe("list");
  });

  it("still opens, on List, when the saved view can't be read", async () => {
    const broken = { ...memory(), getItem: () => Promise.reject(new Error("locked")) };
    expect(await createCalendarViewChoice(broken).load()).toBe("list");
  });

  it("keeps a pick for this launch when it can't be saved", async () => {
    const broken = { ...memory(), setItem: () => Promise.reject(new Error("locked")) };
    const choice = createCalendarViewChoice(broken);
    await choice.save("week");
    expect(await choice.load()).toBe("week");
  });

  it("keeps a pick made while an earlier read was still pending", async () => {
    let finishRead: (value: string | null) => void = () => {};
    const slow = { ...memory(), getItem: () => new Promise<string | null>((resolve) => (finishRead = resolve)) };
    const choice = createCalendarViewChoice(slow);
    const pending = choice.load();
    await choice.save("month");
    finishRead("week");
    expect(await pending).toBe("month");
    expect(await choice.load()).toBe("month");
  });
});
