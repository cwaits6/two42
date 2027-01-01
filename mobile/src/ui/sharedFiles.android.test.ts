import { shareDataFile } from "@/screens/account/shareDataFile";
import { shareMembersFile } from "@/screens/churchAdmin/exportMembers";

import { forgetSharedFiles } from "./sharedFiles.android";
import { shareFile } from "./shareFile";
import { shareTempFile } from "./shareTempFile";

/** The files and folders on the phone, by path. */
const mockDisk = new Set<string>();

jest.mock("./sharedFiles", () => jest.requireActual("./sharedFiles.android"));
jest.mock("@/services", () => ({ backend: {} }));
jest.mock("./shareFile", () => ({ shareFile: jest.fn() }));
jest.mock("expo-file-system", () => {
  const at = (first: string | { path: string }, name?: string) => {
    const parent = typeof first === "string" ? first : first.path;
    return name === undefined ? parent : `${parent}/${name}`;
  };
  function Directory(first: string | { path: string }, name?: string) {
    const path = at(first, name);
    return {
      path,
      name: path.split("/").at(-1),
      get exists() {
        return mockDisk.has(path);
      },
      create: (options?: { intermediates?: boolean }) => {
        const parent = path.slice(0, path.lastIndexOf("/"));
        if (parent !== "CACHE" && !mockDisk.has(parent)) {
          if (!options?.intermediates) throw new Error("no parent folder");
          mockDisk.add(parent);
        }
        mockDisk.add(path);
      },
      delete: () => {
        for (const held of [...mockDisk]) if (held === path || held.startsWith(`${path}/`)) mockDisk.delete(held);
      },
      list: () =>
        [...mockDisk].filter((held) => held.startsWith(`${path}/`) && !held.slice(path.length + 1).includes("/")).map((held) => Directory(held)),
    };
  }
  function File(first: string | { path: string }, name?: string) {
    const uri = at(first, name);
    return { uri, create: () => void mockDisk.add(uri), write: async () => undefined };
  }
  return { Directory, File, Paths: { cache: "CACHE" } };
});

const share = jest.mocked(shareFile);
const WHERE = { route: "/g/[groupId]/directory", step: "save_everyone", what: "Group contact file" };
const contacts = () => shareTempFile({ folder: "group-contacts", name: "a.vcf", contents: "BEGIN:VCARD" }, WHERE);
const files = () => [...mockDisk].filter((path) => path.includes(".")).map((path) => path.split("/").at(-1));

beforeEach(() => {
  jest.clearAllMocks();
  share.mockImplementation(async () => undefined);
  forgetSharedFiles();
  mockDisk.clear();
});

it("keeps a file after the share sheet closes, for the app that has still to read it", async () => {
  expect(await contacts()).toBe(true);
  expect(mockDisk.has(share.mock.calls[0][0])).toBe(true);
});

it("removes the last file when another is shared", async () => {
  await contacts();
  await shareDataFile("{}");
  expect(files()).toEqual(["my-two42-data.json"]);
});

it("leaves a file whose sheet is still open when another is shared", async () => {
  let close = () => {};
  share.mockImplementationOnce(() => new Promise((resolve) => (close = resolve)));
  const first = contacts();
  await shareDataFile("{}");
  expect(files()).toEqual(["a.vcf", "my-two42-data.json"]);
  close();
  await first;
});

it.each([
  ["contacts", contacts, "a.vcf"],
  ["members", () => shareMembersFile("members-hillside.csv", "Email"), "members-hillside.csv"],
  ["data", () => shareDataFile("{}"), "my-two42-data.json"],
  ["messages", () => shareDataFile("{}", "my-two42-messages.json"), "my-two42-messages.json"],
])("shares the %s file itself, and removes it at the next start or sign-out", async (_what, offer, name) => {
  expect(await offer()).toBe(true);
  expect(share.mock.calls[0][0].endsWith(`/${name}`)).toBe(true);
  expect(files()).toEqual([name]);
  forgetSharedFiles();
  expect(files()).toEqual([]);
});

it("removes a file at once when it was never offered", async () => {
  share.mockRejectedValueOnce(new Error("no app"));
  expect(await contacts()).toBe(false);
  expect(await shareDataFile("{}", undefined, () => false)).toBe(true);
  expect(files()).toEqual([]);
});
