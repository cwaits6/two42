import { useSyncExternalStore } from "react";

export type Store<S> = {
  get: () => S;
  set: (next: S) => void;
  subscribe: (listener: () => void) => () => void;
};

/** A value with change listeners, readable from React through useStore. */
export function createStore<S>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (next) => {
      if (Object.is(next, state)) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useStore<S>(store: Pick<Store<S>, "get" | "subscribe">): S {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
