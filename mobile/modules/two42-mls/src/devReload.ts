type Store = { path: string; key: Uint8Array };

/** The three calls a reload leaves out of step, of this module or a stand-in for it. */
type DeviceCalls<H extends number> = {
  createDevice(identity: Uint8Array, store?: Store): Promise<H>;
  openDevice(store: Store): Promise<H>;
  closeDevice(device: H): Promise<void>;
};

/** A note that outlives the JavaScript: a file, read and written whole. */
export type ReloadMemo = { read(): Promise<string | null>; write(text: string): Promise<void> };

type Held = Record<string, number>;

function parse(text: string | null): Held {
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const held: Held = {};
    for (const [path, handle] of Object.entries(parsed)) {
      if (Number.isSafeInteger(handle) && (handle as number) >= 0) held[path] = handle as number;
    }
    return held;
  } catch {
    return {};
  }
}

/**
 * For the development build only. A code reload starts the JavaScript again
 * in the same process, where the device the last run opened still holds its
 * store, so opening it again throws `store_in_use` until the app is quit.
 *
 * This notes which handle holds each store. When an open is refused and the
 * note names a handle this run did not open, that handle is closed and the
 * open made once more. The module still decides: it opens the store only if
 * nothing holds it any longer, so a wrong note changes nothing, and a second
 * open of one store within a run is refused as before.
 */
export function reopenAfterReload<H extends number, M extends DeviceCalls<H>>(mls: M, memo: ReloadMemo): M {
  const mine = new Set<number>();
  // One change to the note at a time, so two opens can't each write over the other's line.
  let queue: Promise<unknown> = Promise.resolve();

  /** Never fails: an open must not fail because the note couldn't be kept. */
  function change(update: (held: Held) => void): Promise<void> {
    const next = queue.then(async () => {
      try {
        const held = parse(await memo.read());
        update(held);
        await memo.write(JSON.stringify(held));
      } catch {
        // Without the note the next reload is refused as it was before; nothing else is lost.
      }
    });
    queue = next;
    return next;
  }

  async function noted(path: string): Promise<number | null> {
    await queue;
    try {
      return parse(await memo.read())[path] ?? null;
    } catch {
      return null;
    }
  }

  async function keep(path: string, handle: H): Promise<H> {
    mine.add(handle);
    await change((held) => {
      held[path] = handle;
    });
    return handle;
  }

  return {
    ...mls,
    async createDevice(identity: Uint8Array, store?: Store): Promise<H> {
      const handle = await mls.createDevice(identity, store);
      return store ? keep(store.path, handle) : handle;
    },
    async openDevice(store: Store): Promise<H> {
      try {
        return await keep(store.path, await mls.openDevice(store));
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code !== "store_in_use") throw error;
        const left = await noted(store.path);
        if (left === null || mine.has(left)) throw error;
        await mls.closeDevice(left as H).catch(() => undefined);
        return keep(store.path, await mls.openDevice(store));
      }
    },
    async closeDevice(device: H): Promise<void> {
      await mls.closeDevice(device);
      mine.delete(device);
      await change((held) => {
        for (const [path, handle] of Object.entries(held)) if (handle === device) delete held[path];
      });
    },
  };
}
