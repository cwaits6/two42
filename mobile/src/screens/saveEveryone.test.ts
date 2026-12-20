import { act, renderHook } from "@testing-library/react-native";
import { Alert, Share, type AlertButton } from "react-native";
import * as Contacts from "expo-contacts";

import { backend } from "@/services";

import { DUPLICATE_NOTICE, SAVE_EVERYONE, useSaveEveryone } from "./saveEveryone";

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
jest.mock("expo-contacts", () => ({
  requestPermissionsAsync: jest.fn(),
  getPermissionsAsync: jest.fn(),
  getContactsAsync: jest.fn(),
  presentFormAsync: jest.fn(),
}));
jest.mock("@/services", () => ({ backend: { groupContactsFile: jest.fn() } }));

const GROUP = "11111111-1111-4111-8111-111111111111";
const VCF = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada Barnes\r\nEND:VCARD\r\n";
const share = jest.spyOn(Share, "share");
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

beforeEach(() => {
  jest.clearAllMocks();
  folders.length = 0;
  uris.length = 0;
  share.mockResolvedValue({ action: "sharedAction", activityType: undefined });
  jest.mocked(backend.groupContactsFile).mockResolvedValue({ ok: true, fileName: "Young-Couples-contacts.vcf", contents: VCF });
});

async function open() {
  const { result } = await renderHook(() => useSaveEveryone(GROUP));
  await act(async () => result.current());
  const [title, message, buttons] = alert.mock.calls[0];
  return { title, message, button: (text: string) => (buttons as AlertButton[]).find((b) => b.text === text)! };
}

it("shows the duplicate notice before the file is made", async () => {
  const { title, message } = await open();
  expect(title).toBe(SAVE_EVERYONE);
  expect(message).toBe(DUPLICATE_NOTICE);
  expect(message).toBe("People already in your contacts will be added again. Your Contacts app can find and merge duplicates.");
  expect(backend.groupContactsFile).not.toHaveBeenCalled();
});

it("makes no file when the member cancels", async () => {
  const { button } = await open();
  expect(button("Cancel").style).toBe("cancel");
  expect(button("Cancel").onPress).toBeUndefined();
  expect(backend.groupContactsFile).not.toHaveBeenCalled();
});

it("opens the share sheet on the group's file, and never touches the address book", async () => {
  const { button } = await open();
  await act(async () => button("Save contacts").onPress!());
  expect(backend.groupContactsFile).toHaveBeenCalledWith(GROUP);
  expect(mockWrite).toHaveBeenCalledWith(VCF);
  expect(uris[0].endsWith("/Young-Couples-contacts.vcf")).toBe(true);
  expect(share).toHaveBeenCalledWith({ url: uris[0] });
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
  for (const call of [Contacts.requestPermissionsAsync, Contacts.getPermissionsAsync, Contacts.getContactsAsync]) {
    expect(call).not.toHaveBeenCalled();
  }
});

it("says a refusal in the web's words and shares nothing", async () => {
  jest.mocked(backend.groupContactsFile).mockResolvedValue({ ok: false, message: "Couldn't save everyone. Try again." });
  const { button } = await open();
  await act(async () => button("Save contacts").onPress!());
  expect(alert).toHaveBeenLastCalledWith("Couldn't save everyone. Try again.");
  expect(share).not.toHaveBeenCalled();
});

it("says so when the share sheet can't open", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  const { button } = await open();
  await act(async () => button("Save contacts").onPress!());
  expect(alert).toHaveBeenLastCalledWith("Couldn't save everyone. Try again.");
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});
