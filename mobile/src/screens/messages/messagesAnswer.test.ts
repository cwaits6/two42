import * as SecureStore from "expo-secure-store";

import type { Viewer } from "@/data/types";
import { logWarn } from "@/log";

import { askMessages, forgetMessagesAnswer, messagesAnswer, messagesSettingSaved, rememberedOff, resetMessagesAnswer } from "./messagesAnswer";

const mockItems = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
  getItem: jest.fn((key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockItems.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockItems.delete(key)),
}));

const ann = { userId: "ann" } as Viewer;
const ben = { userId: "ben" } as Viewer;
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  jest.clearAllMocks();
  mockItems.clear();
  resetMessagesAnswer();
});

describe("the kept Messages answer", () => {
  it("keeps off for the person it was for, and for nobody else", async () => {
    askMessages(ann, async () => false);
    await settle();
    expect(rememberedOff("ann")).toBe(true);
    expect(rememberedOff("ben")).toBe(false);
  });

  it("keeps nothing once Messages is on", async () => {
    askMessages(ann, async () => false);
    await settle();
    askMessages(ann, async () => true, true);
    await settle();
    expect(mockItems.size).toBe(0);
    expect(rememberedOff("ann")).toBe(false);
  });

  it("writes only when the answer changes", async () => {
    for (let n = 0; n < 3; n++) {
      askMessages(ann, async () => false, true);
      await settle();
    }
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  });

  it("changes no answer and writes nothing when a read fails, and asks again", async () => {
    askMessages(ann, async () => false);
    await settle();
    jest.mocked(SecureStore.setItemAsync).mockClear();
    askMessages(ann, () => Promise.reject(new Error("offline")), true);
    await settle();
    expect(messagesAnswer.get()).toEqual({ viewerId: "ann", on: false, phase: "failed" });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    expect(rememberedOff("ann")).toBe(true);

    const read = jest.fn(async () => true);
    askMessages(ann, read);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(messagesAnswer.get()).toEqual({ viewerId: "ann", on: true, phase: "answered" });
  });

  it("forgets the answer in memory and on the phone, and asks the same person again", async () => {
    askMessages(ann, async () => false);
    await settle();
    await forgetMessagesAnswer();
    expect(messagesAnswer.get()).toBeNull();
    expect(mockItems.size).toBe(0);

    const read = jest.fn(async () => false);
    askMessages(ann, read);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(rememberedOff("ann")).toBe(true);
  });

  it("drops an answer that arrives after sign-out, with someone else signed in or not", async () => {
    let answer: (on: boolean) => void = () => {};
    askMessages(ann, () => new Promise((resolve) => (answer = resolve)));
    await forgetMessagesAnswer();
    askMessages(ben, () => new Promise(() => {}));
    answer(false);
    await settle();
    expect(messagesAnswer.get()).toEqual({ viewerId: "ben", on: null, phase: "reading" });
    expect(mockItems.size).toBe(0);
  });

  it("drops a read that fails after sign-out", async () => {
    let fail: (error: Error) => void = () => {};
    askMessages(ann, () => new Promise((_, reject) => (fail = reject)));
    await forgetMessagesAnswer();
    fail(new Error("offline"));
    await settle();
    expect(messagesAnswer.get()).toBeNull();
  });

  it("takes a church admin's own save at once, and keeps it as a read does", async () => {
    askMessages(ann, async () => true);
    await settle();
    messagesSettingSaved(ann, false);
    expect(messagesAnswer.get()).toEqual({ viewerId: "ann", on: false, phase: "answered" });
    await settle();
    expect(rememberedOff("ann")).toBe(true);
    messagesSettingSaved(ann, true);
    await settle();
    expect(rememberedOff("ann")).toBe(false);
  });

  it("isn't undone by a read that was on its way when the save landed, answered or failed", async () => {
    for (const late of ["answer", "fail"] as const) {
      let finish: () => void = () => {};
      askMessages(
        ann,
        () => new Promise((resolve, reject) => (finish = () => (late === "answer" ? resolve(true) : reject(new Error("offline"))))),
        true,
      );
      messagesSettingSaved(ann, false);
      finish();
      await settle();
      expect(messagesAnswer.get()).toEqual({ viewerId: "ann", on: false, phase: "answered" });
    }
  });

  it("removes a save still being written at sign-out", async () => {
    let finish: () => void = () => {};
    jest.mocked(SecureStore.setItemAsync).mockImplementationOnce(async (key, value) => {
      await new Promise<void>((resolve) => (finish = resolve));
      mockItems.set(key, value);
    });
    askMessages(ann, async () => false);
    await settle();
    const forgotten = forgetMessagesAnswer();
    finish();
    await forgotten;
    expect(mockItems.size).toBe(0);
  });

  it("reads as nothing kept when the phone's storage fails, tries the save again, and never logs whose it is", async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("locked"));
    askMessages(ann, async () => false);
    await settle();
    jest.mocked(SecureStore.getItem).mockImplementationOnce(() => {
      throw new Error("locked");
    });
    expect(rememberedOff("ann")).toBe(false);
    expect(logWarn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(jest.mocked(logWarn).mock.calls.map(([what, , context]) => [what, context]))).not.toContain("ann");

    askMessages(ann, async () => false, true);
    await settle();
    expect(rememberedOff("ann")).toBe(true);
  });
});
