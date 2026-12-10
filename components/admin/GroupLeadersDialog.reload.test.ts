// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Result = { data: unknown[] | null; error: { message: string } | null };

const people = [
  { id: "a", first_name: "Ada", last_name: "Lovelace", preferred_name: null },
  { id: "b", first_name: "Ben", last_name: "Okafor", preferred_name: null },
];
const failed: Result = { data: null, error: { message: "permission denied for table group_members" } };

const saved: Result = { data: [{ id: "row" }], error: null };

/**
 * Membership reads and writes are each answered in order; profile reads
 * always succeed, and so does a write with no queued answer.
 */
function stubClient(memberReads: (Result | Promise<Result>)[], writes: (Result | Promise<Result>)[] = []) {
  const from = (table: string) => {
    let writing = false;
    const chain = {
      select: () => (writing ? Promise.resolve(writes.shift() ?? saved) : chain),
      update: () => {
        writing = true;
        return chain;
      },
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      // Each queued answer is a whole list, so anything past its first row is the empty page that ends a read.
      range: async (start: number) => {
        if (start > 0) return { data: [], error: null };
        return table === "profiles" ? { data: people, error: null } : (memberReads.shift() ?? failed);
      },
    };
    return chain;
  };
  return { from };
}

let client: ReturnType<typeof stubClient>;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => client }));
// The failed-load state offers Try again, which reads the app router.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/ui/dialog", () => {
  const passthrough = (tag: string) =>
    function Part({ children }: { children?: ReactNode }) {
      return createElement(tag, null, children);
    };
  return {
    Dialog: passthrough("div"),
    DialogContent: passthrough("div"),
    DialogHeader: passthrough("div"),
    DialogTitle: passthrough("h2"),
    DialogDescription: passthrough("p"),
  };
});

const { GroupLeadersDialog } = await import("./GroupLeadersDialog");

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function tryAgain() {
  const retry = [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again");
  if (!retry) throw new Error('No "Try again" button');
  await act(async () => retry.click());
}

async function click(label: string) {
  const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`No button labelled "${label}"`);
  await act(async () => button.click());
}

function render(group = { id: "g", name: "Tuesday Group" }, onChanged: () => void = () => {}) {
  return act(async () =>
    root.render(
      createElement(GroupLeadersDialog, {
        group,
        onClose: () => {},
        onChanged,
      }),
    ),
  );
}

describe("GroupLeadersDialog after a saved write", () => {
  it("drops the stale leaders when the reload fails", async () => {
    client = stubClient([{ data: [{ profile_id: "a", role: "leader" }], error: null }, failed]);
    const onChanged = vi.fn();
    await act(async () =>
      root.render(
        createElement(GroupLeadersDialog, {
          group: { id: "g", name: "Tuesday Group" },
          onClose: () => {},
          onChanged,
        }),
      ),
    );
    expect(container.textContent).toContain("Ada Lovelace");

    await click("Remove Ada Lovelace as leader");

    expect(onChanged).toHaveBeenCalledOnce();
    expect(container.textContent).not.toContain("Ada Lovelace");
    expect(container.textContent).toContain("Couldn't load this group's leaders.");
    expect(container.textContent).not.toContain("permission denied");
  });

  it("loads the leaders again when Try again is chosen after a failed load", async () => {
    client = stubClient([failed, { data: [{ profile_id: "a", role: "leader" }], error: null }]);
    await render();
    expect(container.textContent).toContain("Couldn't load this group's leaders.");

    await tryAgain();

    expect(container.textContent).toContain("Ada Lovelace");
    expect(container.textContent).not.toContain("Couldn't load");
  });

  it("does not report a change when Try again only repeats the read", async () => {
    client = stubClient([failed, failed, { data: [{ profile_id: "a", role: "leader" }], error: null }]);
    const onChanged = vi.fn();
    await render(undefined, onChanged);

    await tryAgain();
    await tryAgain();

    expect(container.textContent).toContain("Ada Lovelace");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("keeps the other group's leaders when a retried read finishes after it moves on", async () => {
    let finishRetry: (result: Result) => void = () => {};
    const retried = new Promise<Result>((resolve) => {
      finishRetry = resolve;
    });
    client = stubClient([failed, retried, { data: [{ profile_id: "b", role: "leader" }], error: null }]);
    await render();

    await tryAgain();
    await render({ id: "h", name: "Thursday Group" });
    await act(async () => finishRetry({ data: [{ profile_id: "a", role: "leader" }], error: null }));

    expect(container.textContent).toContain("Ben Okafor");
    expect(container.textContent).not.toContain("Ada Lovelace");
  });

  it("shows the new leaders when the reload succeeds", async () => {
    client = stubClient([
      { data: [{ profile_id: "a", role: "leader" }], error: null },
      { data: [{ profile_id: "a", role: "member" }], error: null },
    ]);
    await render();

    await click("Remove Ada Lovelace as leader");

    expect(container.textContent).toContain("This group has no leader yet.");
    expect(container.textContent).not.toContain("Couldn't load");
  });
});

describe("GroupLeadersDialog when a replace saves the new leader but not the removal", () => {
  const before: Result = {
    data: [
      { profile_id: "a", role: "leader" },
      { profile_id: "b", role: "member" },
    ],
    error: null,
  };
  const removalFailed: Result = { data: [], error: null };

  async function replaceAdaWithBen() {
    await click("Replace Ada Lovelace");
    await click("Make Ben Okafor a leader");
  }

  it("says both are leaders and points to the list when the reload succeeds", async () => {
    const after: Result = {
      data: [
        { profile_id: "a", role: "leader" },
        { profile_id: "b", role: "leader" },
      ],
      error: null,
    };
    client = stubClient([before, after], [saved, removalFailed]);
    await render();

    await replaceAdaWithBen();

    expect(container.textContent).toContain(
      "Ben Okafor is a leader now, but Ada Lovelace is still one. Remove them below.",
    );
    expect(container.querySelector('button[aria-label="Remove Ada Lovelace as leader"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Remove Ben Okafor as leader"]')).not.toBeNull();
  });

  it("says both are leaders in words that stay true once a failed reload is retried", async () => {
    const after: Result = {
      data: [
        { profile_id: "a", role: "leader" },
        { profile_id: "b", role: "leader" },
      ],
      error: null,
    };
    const message =
      "Ben Okafor is a leader now, but Ada Lovelace is still one. Remove them from the list once it loads.";
    client = stubClient([before, failed, after], [saved, removalFailed]);
    await render();

    await replaceAdaWithBen();

    expect(container.textContent).toContain(message);
    expect(container.querySelector('button[aria-label="Remove Ada Lovelace as leader"]')).toBeNull();
    expect(container.textContent).not.toContain("Remove them below.");

    await tryAgain();

    expect(container.textContent).toContain(message);
    expect(container.querySelector('button[aria-label="Remove Ada Lovelace as leader"]')).not.toBeNull();
  });
});

describe("GroupLeadersDialog when a write finishes after it moves to another group", () => {
  it("keeps the other group's leaders", async () => {
    let finishWrite: (result: Result) => void = () => {};
    const write = new Promise<Result>((resolve) => {
      finishWrite = resolve;
    });
    client = stubClient(
      [
        { data: [{ profile_id: "a", role: "leader" }], error: null },
        { data: [{ profile_id: "b", role: "leader" }], error: null },
        { data: [{ profile_id: "a", role: "member" }], error: null },
      ],
      [write],
    );
    await render();

    await click("Remove Ada Lovelace as leader");
    await render({ id: "h", name: "Thursday Group" });
    await act(async () => finishWrite(saved));

    expect(container.querySelector('button[aria-label="Remove Ben Okafor as leader"]')).not.toBeNull();
    expect(container.textContent).not.toContain("This group has no leader yet.");
  });

  it("keeps the reopened group's leaders when the write is from an earlier visit", async () => {
    let finishWrite: (result: Result) => void = () => {};
    const write = new Promise<Result>((resolve) => {
      finishWrite = resolve;
    });
    client = stubClient(
      [
        { data: [{ profile_id: "a", role: "leader" }], error: null },
        { data: [{ profile_id: "b", role: "leader" }], error: null },
        { data: [{ profile_id: "a", role: "leader" }], error: null },
        { data: [{ profile_id: "a", role: "member" }], error: null },
      ],
      [write],
    );
    await render();

    await click("Remove Ada Lovelace as leader");
    await render({ id: "h", name: "Thursday Group" });
    await render();
    await act(async () => finishWrite(saved));

    expect(container.querySelector('button[aria-label="Remove Ada Lovelace as leader"]')).not.toBeNull();
    expect(container.textContent).not.toContain("This group has no leader yet.");
  });

  it("lets the admin act on the other group while the write is still pending", async () => {
    client = stubClient(
      [
        { data: [{ profile_id: "a", role: "leader" }], error: null },
        { data: [{ profile_id: "b", role: "leader" }], error: null },
      ],
      [new Promise<Result>(() => {})],
    );
    await render();

    await click("Remove Ada Lovelace as leader");
    await render({ id: "h", name: "Thursday Group" });

    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="Remove Ben Okafor as leader"]');
    expect(remove?.disabled).toBe(false);
  });
});
