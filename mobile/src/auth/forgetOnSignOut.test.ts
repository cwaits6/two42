import { createActiveGroupStore } from "@/groups/activeGroup";

import { forgetOnSignOut } from "./forgetOnSignOut";
import { createSessionStore, type AuthEvent, type AuthPort } from "./session";

type Listener = (event: AuthEvent, session: { user: { id: string } } | null) => void;

function fakeAuth(saved: { user: { id: string } } | null) {
  let listener: Listener = () => {};
  const ok = { error: null };
  const auth: AuthPort = {
    getUser: async () => ({ data: { user: saved ? { id: saved.user.id } : null }, error: null }),
    getSession: async () => ({ data: { session: saved }, error: null }),
    onAuthStateChange: (callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
    signInWithPassword: async () => ok,
    signOut: async (options) => {
      if (options?.scope !== "others") listener("SIGNED_OUT", null);
      return ok;
    },
    resetPasswordForEmail: async () => ok,
    exchangeCodeForSession: async () => ok,
    setSession: async () => ok,
    updateUser: async () => ok,
  };
  return { auth, emit: (event: AuthEvent, session: { user: { id: string } } | null) => listener(event, session) };
}

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => void values.set(key, value),
    removeItem: async (key: string) => void values.delete(key),
  };
}

/** A phone signed in as u1 with a group and All groups chosen. */
async function signedInWithChoices(saved: { user: { id: string } } | null = { user: { id: "u1" } }) {
  const { auth, emit } = fakeAuth(saved);
  const session = createSessionStore(auth, { redirectTo: "two42://auth/callback", passkeySignIn: async () => ({ ok: true }) });
  const storage = memoryStorage();
  const activeGroup = createActiveGroupStore(storage);
  forgetOnSignOut(session, activeGroup);
  await activeGroup.select("g1");
  await activeGroup.showAll(true);
  expect([...storage.values]).toEqual([
    ["two42.activeGroup", "g1"],
    ["two42.allGroups", "1"],
  ]);
  await session.start();
  return { session, storage, activeGroup, emit };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function expectForgotten({ storage, activeGroup }: Awaited<ReturnType<typeof signedInWithChoices>>) {
  expect(storage.values.has("two42.activeGroup")).toBe(false);
  expect(storage.values.has("two42.allGroups")).toBe(false);
  expect(activeGroup.get()).toBeNull();
  expect(activeGroup.allGroups.get()).toBe(false);
}

describe("forgetOnSignOut", () => {
  it("removes the stored group and All groups choice on sign-out", async () => {
    const phone = await signedInWithChoices();
    await phone.session.signOut();
    await settle();
    expectForgotten(phone);
  });

  it("removes them when the session ends on its own", async () => {
    const phone = await signedInWithChoices();
    phone.emit("SIGNED_OUT", null);
    await settle();
    expectForgotten(phone);
  });

  it("removes them when the saved session is gone at launch", async () => {
    const phone = await signedInWithChoices(null);
    await settle();
    expectForgotten(phone);
  });

  it("removes them when another account signs in without a sign-out between", async () => {
    const phone = await signedInWithChoices();
    phone.emit("SIGNED_IN", { user: { id: "u2" } });
    await settle();
    expectForgotten(phone);
  });

  it("keeps them through a token refresh and a relaunch for the same member", async () => {
    const phone = await signedInWithChoices();
    phone.emit("TOKEN_REFRESHED", { user: { id: "u1" } });
    await settle();
    expect(phone.storage.values.get("two42.activeGroup")).toBe("g1");
    expect(phone.storage.values.get("two42.allGroups")).toBe("1");
    expect(phone.activeGroup.get()).toBe("g1");
    expect(phone.activeGroup.allGroups.get()).toBe(true);
  });

  it("keeps the next member's choices after signing in again", async () => {
    const phone = await signedInWithChoices();
    await phone.session.signOut();
    await settle();
    phone.emit("SIGNED_IN", { user: { id: "u2" } });
    await phone.activeGroup.select("g2");
    await settle();
    expect(phone.storage.values.get("two42.activeGroup")).toBe("g2");
  });

  it("keeps choices the next member makes before the removal finishes", async () => {
    const phone = await signedInWithChoices();
    phone.emit("SIGNED_IN", { user: { id: "u2" } });
    await Promise.all([phone.activeGroup.select("g2"), phone.activeGroup.showAll(true)]);
    await settle();
    expect([...phone.storage.values]).toEqual([
      ["two42.activeGroup", "g2"],
      ["two42.allGroups", "1"],
    ]);
    expect(phone.activeGroup.allGroups.get()).toBe(true);
  });
});
