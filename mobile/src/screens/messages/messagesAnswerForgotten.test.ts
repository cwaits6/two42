import * as SecureStore from "expo-secure-store";

import type { Viewer } from "@/data/types";
import { SEED_PASSWORD } from "@/demo/seedPeople";
import { session } from "@/services";

import { askMessages, messagesAnswer } from "./messagesAnswer";

const mockItems = new Map<string, string>();
jest.mock("@/config", () => ({ ...jest.requireActual("@/config"), DEMO_MODE: true }));
jest.mock("expo-secure-store", () => ({
  getItem: jest.fn((key: string) => mockItems.get(key) ?? null),
  getItemAsync: jest.fn(async (key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockItems.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockItems.delete(key)),
}));
jest.mock("@/push/notifications", () => ({
  forgetThisDevice: jest.fn(async () => undefined),
  resumeRegistration: jest.fn(),
  unregisterThisDevice: jest.fn(async () => true),
}));

const settle = () => new Promise((done) => setTimeout(done, 0));

it("forgets the kept Messages answer at sign-out", async () => {
  const stop = await session.start();
  await session.signIn("zoe.dummyfield@example.test", SEED_PASSWORD);
  const state = session.get();
  if (state.status !== "signedIn") throw new Error("not signed in");
  askMessages({ userId: state.userId } as Viewer, async () => false);
  await settle();
  expect(mockItems.get("two42.messagesOff")).toBe(state.userId);

  await session.signOut();
  await settle();
  expect(session.get().status).toBe("signedOut");
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("two42.messagesOff");
  expect(mockItems.has("two42.messagesOff")).toBe(false);
  expect(messagesAnswer.get()).toBeNull();
  stop();
});
