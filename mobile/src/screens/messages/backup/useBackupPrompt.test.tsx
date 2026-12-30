import { act, renderHook, waitFor } from "@testing-library/react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { useBackupPrompt } from "./useBackupPrompt";

let focusRun: (() => void | (() => void)) | null = null;
jest.mock("expo-router", () => ({
  useFocusEffect: (run: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual("react");
    focusRun = run;
    useEffect(() => run(), [run]);
  },
}));
jest.mock("@/services", () => ({ backend: { backupPrompt: jest.fn() } }));

const viewer = { userId: "me", orgId: "o1" } as Viewer;
const read = jest.mocked(backend.backupPrompt);

/** Messages coming back into view, as the tab does when it is chosen again. */
const focus = () => act(async () => void focusRun?.());

beforeEach(() => read.mockReset());

it("reads again when Messages comes back into view after a failed read", async () => {
  read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce("offer");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("none"));
  await focus();
  await waitFor(() => expect(result.current.prompt).toBe("offer"));
});

it("shows a reminder that came due while Messages stayed open", async () => {
  read.mockResolvedValueOnce("none").mockResolvedValueOnce("remind");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("none"));
  await focus();
  await waitFor(() => expect(result.current.prompt).toBe("remind"));
});

it("takes an untouched offer away once backup was turned on in Settings", async () => {
  read.mockResolvedValueOnce("offer").mockResolvedValueOnce("none");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("offer"));
  await focus();
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current.prompt).toBe("none");
});

it.each(["unknown", "failed"])("keeps the page that shows when the next read is %s", async (how) => {
  read.mockResolvedValueOnce("restore");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("restore"));
  if (how === "unknown") read.mockResolvedValueOnce("unknown");
  else read.mockRejectedValueOnce(new Error("offline"));
  await focus();
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current.prompt).toBe("restore");
});

it("offers nothing when the first read can't tell", async () => {
  read.mockResolvedValueOnce("unknown");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("none"));
});

it("leaves the page alone while the person is in the middle of it", async () => {
  read.mockResolvedValueOnce("offer").mockResolvedValue("none");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("offer"));
  await act(async () => result.current.hold(true));
  await focus();
  expect(read).toHaveBeenCalledTimes(1);
  expect(result.current.prompt).toBe("offer");
  await act(async () => result.current.hold(false));
  await focus();
  expect(result.current.prompt).toBe("none");
});

it.each(["dismissed the offer", "tapped a choice"])("drops a read that began before the person %s", async (what) => {
  read.mockResolvedValueOnce("offer");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("offer"));
  let answer = (_: "offer" | "none") => {};
  read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await focus();
  const dismissed = what === "dismissed the offer";
  await act(async () => (dismissed ? result.current.done() : result.current.hold(true)));
  await act(async () => answer(dismissed ? "offer" : "none"));
  expect(result.current.prompt).toBe(dismissed ? "none" : "offer");
});

it("doesn't read again right after the offer is dismissed", async () => {
  read.mockResolvedValue("offer");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("offer"));
  await act(async () => result.current.done());
  expect(result.current.prompt).toBe("none");
  expect(read).toHaveBeenCalledTimes(1);
});
