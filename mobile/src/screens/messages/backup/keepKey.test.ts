import type { Viewer } from "@/data/types";

import { keyAccount, keyHost } from "./keepKey";

const viewer = { userId: "me", firstName: "Henry", preferredName: "Hank", lastName: "Mockingham", suffix: null } as Viewer;

// Changing either leaves behind the keys people saved with an earlier version, and changing the host leaves every passkey behind too.
describe("where earlier versions saved the key", () => {
  it("is under the web app's own https host, and nothing else", () => {
    expect(keyHost("https://app.two42.io")).toBe("app.two42.io");
    expect(keyHost("http://localhost:3100")).toBeNull();
    expect(keyHost("")).toBeNull();
  });

  it("is named for the person", () => {
    expect(keyAccount(viewer)).toBe("Messages key (Henry Mockingham)");
    expect(keyAccount({ ...viewer, firstName: "", lastName: "" })).toBe("Messages key (me)");
  });
});
