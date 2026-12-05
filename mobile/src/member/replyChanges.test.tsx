import { act, renderHook } from "@testing-library/react-native";

import { publishReply, replyChanges, useReplyChanges, type ReplyChange } from "./replyChanges";

const going: ReplyChange = { eventId: "e1", date: "2026-11-07", status: "yes" };

describe("reply changes", () => {
  it("tells every mounted screen about a saved reply, the same answer twice included", async () => {
    const home: ReplyChange[] = [];
    const page: ReplyChange[] = [];
    await renderHook(() => useReplyChanges((change) => home.push(change)));
    await renderHook(() => useReplyChanges((change) => page.push(change)));

    await act(async () => publishReply(going));
    await act(async () => publishReply(going));
    await act(async () => publishReply({ ...going, status: null }));

    expect(home).toEqual([going, going, { ...going, status: null }]);
    expect(page).toEqual(home);
    expect(replyChanges.get()).toEqual({ ...going, status: null });
  });

  it("stops telling a screen once it is gone, and calls the newest handler", async () => {
    const seen: string[] = [];
    const { rerender, unmount } = await renderHook(({ tag }: { tag: string }) => useReplyChanges(() => seen.push(tag)), {
      initialProps: { tag: "first" },
    });
    await rerender({ tag: "second" });
    await act(async () => publishReply(going));
    await unmount();
    await act(async () => publishReply(going));
    expect(seen).toEqual(["second"]);
  });
});
