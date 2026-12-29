import type { Viewer } from "@/data/types";

import { credentials } from "../../../../modules/two42-credentials";

import { addByHandSteps, passwordAppNote } from "./copy";
import { keyAccount, keyHost, saveToPasswordApp } from "./keepKey";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("../../../../modules/two42-credentials", () => ({ credentials: { savePassword: jest.fn() } }));
jest.mock("@/config", () => ({ API_URL: "https://app.two42.io" }));
// The real log, so the lines are read as they would be written.
jest.mock("@/log", () => jest.requireActual("@/log"));

const KEY = "ABCDEFGHJKMNPQRSTVWXYZ23";
const DASHED = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23";

const viewer: Viewer = {
  userId: "me",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Henry",
  preferredName: "Hank",
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/New_York",
  churchName: "Sample Organization",
};

const savePassword = jest.mocked(credentials!.savePassword);
let sink: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  sink = jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => sink.mockRestore());

const lines = () => sink.mock.calls.map(([line]) => JSON.parse(line as string));

describe("the entry in the password app", () => {
  it("is under the web app's own https host, and nothing else", () => {
    expect(keyHost("https://app.two42.io")).toBe("app.two42.io");
    expect(keyHost("http://localhost:3100")).toBeNull();
    expect(keyHost("")).toBeNull();
  });

  // Changing any of these leaves the keys people saved earlier behind.
  it("keeps the host, account name and form earlier versions saved", async () => {
    savePassword.mockResolvedValue({ result: "asked" });
    await saveToPasswordApp(viewer, KEY);
    expect(savePassword).toHaveBeenCalledWith("app.two42.io", "Messages key (Henry Mockingham)", DASHED, "two42 Messages Backup Key");
    expect(keyAccount({ ...viewer, firstName: "", lastName: "" })).toBe("Messages key (me)");
  });
});

describe("how a save ends", () => {
  it.each(["saved", "asked", "declined"] as const)("%s is passed on, and logs nothing", async (result) => {
    savePassword.mockResolvedValue({ result });
    expect(await saveToPasswordApp(viewer, KEY)).toBe(result);
    expect(sink).not.toHaveBeenCalled();
  });

  it("a failure logs the error's code", async () => {
    savePassword.mockResolvedValue({ result: "failed", code: "AuthorizationError.1004" });
    expect(await saveToPasswordApp(viewer, KEY)).toBe("failed");
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        what: "Messages key not offered to a password app",
        step: "save_password",
        code: "AuthorizationError.1004",
      }),
    ]);
  });

  it.each([
    ["no_module", { credentials: null }, "https://app.two42.io"],
    ["no_host", undefined, "http://localhost:3100"],
  ])("%s: a save that can't be tried is a failure", async (code, noModule, url) => {
    const save = jest.fn(async () => ({ result: "asked" }));
    jest.resetModules();
    jest.doMock("../../../../modules/two42-credentials", () => noModule ?? { credentials: { savePassword: save } });
    jest.doMock("@/config", () => ({ API_URL: url }));
    // Loaded again, because both are read when the file loads.
    const again = jest.requireActual<typeof import("./keepKey")>("./keepKey");
    expect(await again.saveToPasswordApp(viewer, KEY)).toBe("failed");
    expect(save).not.toHaveBeenCalled();
    expect(lines()).toEqual([expect.objectContaining({ step: "save_password", code })]);
  });

  it("a throw that quotes the key is a failure, and the key is in no line", async () => {
    savePassword.mockRejectedValue(Object.assign(new Error(`could not save ${DASHED}`), { code: KEY }));
    expect(await saveToPasswordApp(viewer, KEY)).toBe("failed");
    expect(lines()).toEqual([expect.objectContaining({ step: "save_password", code: "threw" })]);
    const written = JSON.stringify(sink.mock.calls);
    expect(written).not.toContain(KEY);
    expect(written).not.toContain(DASHED);
  });
});

describe("adding the key by hand", () => {
  it("leaves out the website when there is none to file the key under", () => {
    const account = keyAccount(viewer);
    expect(addByHandSteps(null, account)[2]).toBe(
      "Paste the key as the password. Enter Messages key (Henry Mockingham) as the username.",
    );
    expect(passwordAppNote(null, account)).toBe(
      "To add the key to a password app yourself, copy it and enter Messages key (Henry Mockingham) as the username.",
    );
  });
});
