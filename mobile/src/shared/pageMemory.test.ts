import type { SessionState } from "@/auth/session";
import type { GroupMembership, Viewer } from "@/data/types";

import { createPageMemory, PAGE_MEMORY_LIMIT, pageMemory } from "./pageMemory";
import { noteAccess, startPageMemoryRules } from "./pageMemoryRules";
import { createStore } from "./store";

let memoryWarning: () => void = () => {};
jest.mock("react-native", () => ({
  AppState: { addEventListener: (_event: string, listener: () => void) => void (memoryWarning = listener) },
}));

const signedIn = (userId: string) => ({ status: "signedIn", userId }) as SessionState;
const signedOut = { status: "signedOut" } as SessionState;
const viewer = { userId: "u1", orgId: "o1", role: "member" } as Viewer;
const group = (permissions: string[] = []): GroupMembership => ({ groupId: "g1", name: "Group A", isLeader: false, permissions, color: "" });
const keep = (key = "home") => pageMemory.set(key, "kept", pageMemory.generation());

describe("the page memory", () => {
  it("holds a bounded number of pages, dropping the one used longest ago", () => {
    const memory = createPageMemory();
    memory.set("first", 0, 0);
    for (let i = 0; i < 500; i += 1) {
      memory.set(`page ${i}`, i, 0);
      memory.get("first");
    }
    expect(memory.size()).toBe(PAGE_MEMORY_LIMIT);
    expect(memory.get("first")).toEqual({ data: 0 });
    expect(memory.get("page 499")).toEqual({ data: 499 });
    expect(memory.get("page 440")).toBeNull();
  });

  it("tells nothing kept from an empty answer that was kept", () => {
    const memory = createPageMemory();
    memory.set("none", undefined, 0);
    expect(memory.get("none")).toEqual({ data: undefined });
    expect(memory.get("other")).toBeNull();
  });

  it("drops an answer whose read began before a clear", () => {
    const memory = createPageMemory();
    const readIn = memory.generation();
    memory.clear();
    memory.set("home", "the last person's", readIn);
    expect(memory.get("home")).toBeNull();
  });

  it("clears what is kept elsewhere with it", () => {
    const memory = createPageMemory();
    const clear = jest.fn();
    memory.alsoClear(clear);
    memory.clear();
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe("what empties the page memory", () => {
  const session = createStore<SessionState>({ status: "loading" } as SessionState);
  startPageMemoryRules(session);

  it("a sign-out or a session that ended, with a read on its way, so the next person finds nothing", () => {
    session.set(signedIn("u1"));
    keep();
    const readIn = pageMemory.generation();
    session.set(signedOut);
    expect(pageMemory.size()).toBe(0);
    session.set(signedIn("u2"));
    pageMemory.set("home", "u1's", readIn);
    expect(pageMemory.size()).toBe(0);
  });

  it("a link that signs in another account, but not a new token for the same one", () => {
    session.set(signedIn("u2"));
    keep();
    session.set(signedIn("u2"));
    expect(pageMemory.size()).toBe(1);
    session.set(signedIn("u3"));
    expect(pageMemory.size()).toBe(0);
  });

  it("the system running short of memory", () => {
    keep();
    memoryWarning();
    expect(pageMemory.size()).toBe(0);
  });

  it("a change in the person's role, groups or permissions, and not a read that found them the same", () => {
    noteAccess(viewer, [group()]);
    keep();
    noteAccess({ ...viewer }, [group()]);
    expect(pageMemory.size()).toBe(1);
    noteAccess(viewer, [group(["teams"])]);
    expect(pageMemory.size()).toBe(0);
    keep();
    noteAccess(viewer, []);
    expect(pageMemory.size()).toBe(0);
    keep();
    noteAccess({ ...viewer, role: "admin" } as Viewer, []);
    expect(pageMemory.size()).toBe(0);
  });
});
