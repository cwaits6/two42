import { act, renderHook } from "@testing-library/react-native";
import { startTransition } from "react";
import { createRoot } from "test-renderer";

import { ReadError } from "@/data/backend";
import type { OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { useConversation } from "./useConversation";

jest.mock("@/services", () => ({ backend: { openConversation: jest.fn(), messagesEnabled: async () => true } }));

const openConversation = jest.mocked(backend.openConversation);
const viewer = { userId: "me", orgId: "o1" } as Viewer;
const conversation = (resume = async () => {}) => ({ close: jest.fn(), resume: jest.fn(resume) }) as unknown as OpenConversation;
const open = (options?: { fresh: boolean }) => renderHook(() => useConversation(viewer, "c1", "/test", options));

beforeEach(() => jest.clearAllMocks());

it("shows a conversation opened before in the first frame, without opening it again", async () => {
  const c = conversation();
  openConversation.mockResolvedValue(c);
  const first = await open();
  expect(first.result.current.state).toEqual({ status: "ready", data: c });
  await first.unmount();
  expect(c.close).toHaveBeenCalledTimes(1);
  const states: string[] = [];
  const second = await renderHook(() => {
    const opened = useConversation(viewer, "c1", "/test");
    states.push(opened.state.status);
    return opened;
  });
  expect(new Set(states)).toEqual(new Set(["ready"]));
  expect(second.result.current.state).toEqual({ status: "ready", data: c });
  expect(openConversation).toHaveBeenCalledTimes(1);
});

it("opens it anew for a page that sends something about it, and closes that one after", async () => {
  openConversation.mockResolvedValueOnce(conversation());
  await (await open()).unmount();
  const c = conversation();
  let land: (opened: OpenConversation) => void = () => {};
  openConversation.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
  const report = await open({ fresh: true });
  expect(report.result.current.state).toEqual({ status: "loading" });
  await act(async () => land(c));
  expect(report.result.current.state).toEqual({ status: "ready", data: c });
  await report.unmount();
  expect(c.close).toHaveBeenCalledTimes(1);
});

it("takes it away when the server no longer lists it for the viewer", async () => {
  let refuse: (error: unknown) => void = () => {};
  const c = conversation(() => new Promise<void>((_, reject) => (refuse = reject)));
  openConversation.mockResolvedValueOnce(c);
  await (await open()).unmount();
  openConversation.mockRejectedValue(new ReadError("R2", { code: "no_rows" }));
  const again = await open();
  expect(again.result.current.state).toEqual({ status: "ready", data: c });
  await act(async () => refuse(new ReadError("R1", { code: "no_rows" })));
  expect(again.result.current.state).toEqual({ status: "failed", reference: "R2" });
});

it("opens it anew when it is refused before the page says it shows it, as when a navigation opens the page", async () => {
  const ended = conversation(async () => {
    throw new ReadError("R1", { code: "no_rows" });
  });
  openConversation.mockResolvedValueOnce(ended);
  await (await open()).unmount();
  openConversation.mockClear();
  const anew = conversation();
  openConversation.mockResolvedValue(anew);
  const shown: unknown[] = [];
  function Page() {
    const { state } = useConversation(viewer, "c1", "/test");
    shown.push(state.status === "ready" ? state.data : state.status);
    return null;
  }
  // act would run the page's effects before the refusal lands. The router opens a page in a transition, which runs them after it.
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const before = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  const root = createRoot();
  try {
    startTransition(() => root.render(<Page />));
    await new Promise((done) => setTimeout(done, 100));
    expect(shown[0]).toBe(ended);
    expect(shown.at(-1)).toBe(anew);
    expect(openConversation).toHaveBeenCalledTimes(1);
  } finally {
    root.unmount();
    await new Promise((done) => setTimeout(done, 0));
    environment.IS_REACT_ACT_ENVIRONMENT = before;
  }
});
