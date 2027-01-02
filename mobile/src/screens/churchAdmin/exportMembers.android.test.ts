import { act, renderHook } from "@testing-library/react-native";
import { shareAsync } from "expo-sharing";
import { Alert, Share } from "react-native";

import { backend } from "@/services";

import { useExportMembers } from "./exportMembers";

type Folder = { path: string };
/** What was written, by path. */
const mockDisk = new Map<string, string>();
jest.mock("@/ui/shareFile", () => jest.requireActual("@/ui/shareFile.android"));
jest.mock("@/ui/sharedFiles", () => jest.requireActual("@/ui/sharedFiles.android"));
jest.mock("./dialog", () => jest.requireActual("./dialog.android"));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));
jest.mock("expo-file-system", () => {
  const at = (parent: string | Folder, name: string) => `${typeof parent === "string" ? parent : parent.path}/${name}`;
  return {
    Directory: function Directory(parent: string | Folder, name: string) {
      const path = at(parent, name);
      const remove = () => [...mockDisk.keys()].filter((held) => held.startsWith(`${path}/`)).forEach((held) => mockDisk.delete(held));
      return { path, name, exists: true, create: jest.fn(), list: () => [], delete: remove };
    },
    File: function File(parent: string | Folder, name: string) {
      const uri = at(parent, name);
      return { uri, create: jest.fn(), write: async (text: string) => void mockDisk.set(uri, text) };
    },
    Paths: { cache: "file:///CACHE" },
  };
});
jest.mock("@/services", () => ({ backend: { exportMembers: jest.fn() } }));

const NAME = "members-hillside-2026-12-08.csv";
const CSV = "First name,Email\r\nAna,ana@example.com";
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const text = jest.spyOn(Share, "share");

beforeEach(() => {
  jest.clearAllMocks();
  mockDisk.clear();
  jest.mocked(backend.exportMembers).mockResolvedValue({ ok: true, fileName: NAME, csv: CSV });
});

async function exportOnce() {
  const { result } = await renderHook(() => useExportMembers());
  await act(async () => result.current.run());
}

it("hands Android's share sheet the members file itself, under its own name", async () => {
  await exportOnce();
  expect(shareAsync).toHaveBeenCalledTimes(1);
  const [shared] = jest.mocked(shareAsync).mock.calls[0];
  expect(shared.startsWith("file:///CACHE/shared-files/members-export-")).toBe(true);
  expect(shared.endsWith(`/${NAME}`)).toBe(true);
  expect(mockDisk.get(shared)).toBe(CSV);
  // React Native's own sheet sends a line of text on Android, never the file.
  expect(text).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
});

it("says it couldn't export, in a message Back closes, and keeps no copy", async () => {
  jest.mocked(shareAsync).mockRejectedValueOnce(new Error("no app"));
  await exportOnce();
  expect(alert).toHaveBeenCalledWith("Couldn't export the members. Try again.", undefined, undefined, { cancelable: true });
  expect(mockDisk.size).toBe(0);
});
