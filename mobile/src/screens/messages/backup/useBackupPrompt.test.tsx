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

it("doesn't read again while the offer shows, nor right after it is dismissed", async () => {
  read.mockResolvedValue("offer");
  const { result } = await renderHook(() => useBackupPrompt(viewer, true));
  await waitFor(() => expect(result.current.prompt).toBe("offer"));
  await focus();
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => result.current.done());
  expect(result.current.prompt).toBe("none");
  expect(read).toHaveBeenCalledTimes(1);
});
