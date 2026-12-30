import { render } from "@testing-library/react-native";
import type { ComponentType } from "react";

import type { Backend } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { SEED_PASSWORD } from "@/demo/seedPeople";
import { GroupContext } from "@/member/GroupContext";

/**
 * Whole pages over the demo backend, for the tests of what a page shows as it opens. Each test file
 * names these in its own jest.mock calls, which have to be written there.
 */
export const world = {
  params: {} as Record<string, string>,
  viewer: null as unknown as Viewer,
  groups: [] as GroupMembership[],
  /** While true every read hangs, so only what the phone already holds can be on screen. */
  stalled: false,
  /** What a read answers instead, by its name; it is given the demo's own answer. */
  reads: {} as Record<string, (stored: () => Promise<never>) => Promise<unknown>>,
  /** What the page asked for when it came into view, to run again as a return does. */
  focus: new Set<() => void>(),
};

export const back = jest.fn();

export function routerMock() {
  const { useEffect } = jest.requireActual("react");
  const nothing = () => null;
  const Toolbar = Object.assign(nothing, { Button: nothing, Menu: nothing, MenuAction: nothing, View: nothing, Spacer: nothing });
  const router = { push: jest.fn(), back, replace: jest.fn(), navigate: jest.fn(), setParams: jest.fn(), dismissTo: jest.fn() };
  return {
    Stack: { Screen: nothing, Toolbar, SearchBar: nothing },
    Redirect: nothing,
    Link: nothing,
    router,
    useRouter: () => router,
    useNavigation: () => ({ setOptions: jest.fn(), isFocused: () => true, addListener: () => () => {} }),
    useLocalSearchParams: () => world.params,
    useIsFocused: () => true,
    usePathname: () => "/",
    useFocusEffect: (effect: () => void) =>
      useEffect(() => {
        const left = effect() as unknown;
        world.focus.add(effect);
        return () => {
          world.focus.delete(effect);
          if (typeof left === "function") left();
        };
      }, [effect]),
  };
}

export const memberMock = () => ({
  useViewer: () => world.viewer,
  useMember: () => ({ viewer: world.viewer, groups: world.groups, reload: () => {}, refreshing: false }),
});

export function servicesMock() {
  const { createDemoBackend } = jest.requireActual("@/demo/backend");
  const demo = createDemoBackend();
  return {
    pushDevices: null,
    session: { get: () => ({ status: "signedIn", userId: "x" }), subscribe: () => () => {} },
    activeGroup: { allGroups: { get: () => false, subscribe: () => () => {} } },
    backend: new Proxy(demo, {
      get(target, name: string) {
        const value = target[name];
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          // The church's Messages setting is held for the launch, so a read of it left hanging would outlast its page.
          if (world.stalled && name !== "watchMessages" && name !== "messagesEnabled") return new Promise(() => {});
          const stored = () => value.apply(target, args);
          return world.reads[name] ? world.reads[name](stored) : stored();
        };
      },
    }),
  };
}

/** Signs in to the demo as `email`, a leader of each of their groups. */
export async function signIn(backend: Backend, email = "admin@local.dev"): Promise<void> {
  Object.assign(world, { params: {}, stalled: false, reads: {} });
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  world.viewer = (await backend.viewer())!;
  world.groups = (await backend.memberships(world.viewer)).map((group) => ({ ...group, isLeader: true }));
}

export const page = (Page: ComponentType) => (
  <GroupContext.Provider value={{ viewer: world.viewer, group: world.groups[0] }}>
    <Page />
  </GroupContext.Provider>
);
export const show = (Page: ComponentType) => render(page(Page));
