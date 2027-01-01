import { act, renderHook } from "@testing-library/react-native";
import { Contact } from "expo-contacts";
import { Alert, Dimensions, Platform } from "react-native";

import type { DirectoryPerson } from "@/data/types";

import { saveContact } from "./saveContact";
import { DUPLICATE_NOTICE, SAVE_EVERYONE, useSaveEveryone } from "./saveEveryone";

jest.mock("./churchAdmin/dialog", () => jest.requireActual("./churchAdmin/dialog.android"));
jest.mock("expo-contacts", () => ({ Contact: { presentCreateForm: jest.fn() } }));
jest.mock("expo-file-system", () => ({
  Directory: function Directory() {
    return { exists: false };
  },
  File: jest.fn(),
  Paths: { cache: "CACHE" },
}));
jest.mock("expo-image-manipulator", () => ({}));
jest.mock("@/data/photoLinks", () => ({ photoLinks: {} }));
jest.mock("@/ui/shareTempFile", () => ({ shareTempFile: jest.fn() }));
jest.mock("@/services", () => ({ backend: {} }));
jest.mock("./contactFromPerson", () => ({ contactFromPerson: () => ({}) }));

jest.replaceProperty(Platform, "OS", "android");
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const textAt = (fontScale: number) =>
  jest.spyOn(Dimensions, "get").mockReturnValue({ width: 360, height: 640, scale: 2, fontScale } as never);

const QUESTIONS: [title: string, message: string, ask: () => Promise<unknown>][] = [
  [SAVE_EVERYONE, DUPLICATE_NOTICE, async () => {
    const { result } = await renderHook(() => useSaveEveryone("g1"));
    await act(async () => result.current());
  }],
  ["Couldn’t open your contacts", "Try again.", async () => {
    jest.mocked(Contact.presentCreateForm).mockRejectedValue(new Error("no contacts app"));
    await saveContact({ avatar_url: null } as DirectoryPerson, { household: null, groupName: null, churchName: "", timeZone: "UTC" });
  }],
];

it.each(QUESTIONS)("keeps every word of “%s” at the largest text on a small phone", async (title, message, ask) => {
  textAt(1);
  await ask();
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([title, message]);
  textAt(2);
  await ask();
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual(["two42", `${title}\n\n${message}`]);
  expect(alert.mock.lastCall![3]).toMatchObject({ cancelable: true });
});
