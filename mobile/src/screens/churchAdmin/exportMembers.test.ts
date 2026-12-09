import { act, renderHook } from "@testing-library/react-native";
import { Alert, Share } from "react-native";

import { logError, logWarn } from "@/log";
import { backend } from "@/services";

import { useExportMembers } from "./exportMembers";

type MockFolder = { name: string; exists: boolean; create: jest.Mock; delete: jest.Mock };

const folders: MockFolder[] = [];
const uris: string[] = [];
const mockWrite = jest.fn(async (_text: string) => undefined);

jest.mock("expo-file-system", () => ({
  Directory: function Directory(parent: string, name: string) {
    const folder: MockFolder = {
      name: `${parent}/${name}`,
      exists: false,
      create: jest.fn(() => {
        folder.exists = true;
      }),
      delete: jest.fn(() => {
        folder.exists = false;
      }),
    };
    folders.push(folder);
    return folder;
  },
  File: function File(folder: MockFolder, name: string) {
    const uri = `file:///${folder.name}/${name}`;
    uris.push(uri);
    return { uri, create: jest.fn(), write: mockWrite };
  },
  Paths: { cache: "CACHE" },
}));
jest.mock("@/services", () => ({ backend: { exportMembers: jest.fn() } }));

const share = jest.spyOn(Share, "share");
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const CSV = "First name,Email\r\nSecretname,secret@example.com";

beforeEach(() => {
  jest.clearAllMocks();
  folders.length = 0;
  uris.length = 0;
  jest.mocked(backend.exportMembers).mockResolvedValue({ ok: true, fileName: "members-hillside-2026-12-08.csv", csv: CSV });
});

async function exportOnce() {
  const { result } = await renderHook(() => useExportMembers());
  await act(async () => result.current.run());
  return result;
}

it("writes the route's file under its name and opens the share sheet on it, then removes it", async () => {
  share.mockResolvedValue({ action: "sharedAction", activityType: undefined });
  await exportOnce();
  expect(mockWrite).toHaveBeenCalledWith(CSV);
  expect(uris[0].endsWith("/members-hillside-2026-12-08.csv")).toBe(true);
  expect(share).toHaveBeenCalledWith({ url: uris[0] });
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
  expect(alert).not.toHaveBeenCalled();
});

it("removes the file when the sheet is cancelled or can't open", async () => {
  share.mockResolvedValueOnce({ action: "dismissedAction", activityType: undefined });
  await exportOnce();
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
  share.mockRejectedValueOnce(new Error("no sheet"));
  await exportOnce();
  expect(folders[1].delete).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith("Couldn't export the members. Try again.");
});

it("runs one export however fast it is tapped", async () => {
  let finish: (value: { ok: true; fileName: string; csv: string }) => void = () => {};
  jest.mocked(backend.exportMembers).mockReturnValue(new Promise((resolve) => (finish = resolve)));
  share.mockResolvedValue({ action: "sharedAction", activityType: undefined });
  const { result } = await renderHook(() => useExportMembers());
  await act(async () => {
    void result.current.run();
    void result.current.run();
  });
  expect(result.current.exporting).toBe(true);
  await act(async () => finish({ ok: true, fileName: "m.csv", csv: CSV }));
  expect(backend.exportMembers).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledTimes(1);
  expect(result.current.exporting).toBe(false);
});

it("says a refusal in the web's words and writes nothing", async () => {
  jest.mocked(backend.exportMembers).mockResolvedValue({ ok: false, message: "Couldn't export the members. You don't have permission to do that." });
  await exportOnce();
  expect(alert).toHaveBeenCalledWith("Couldn't export the members. You don't have permission to do that.");
  expect(folders).toHaveLength(0);
});

it("never logs the file's contents or where it is", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  await exportOnce();
  const logged = JSON.stringify([...jest.mocked(logError).mock.calls, ...jest.mocked(logWarn).mock.calls].map(([what, , context]) => [what, context]));
  expect(logged).not.toContain("Secretname");
  expect(logged).not.toContain("file://");
  expect(logged).not.toContain("CACHE");
});
