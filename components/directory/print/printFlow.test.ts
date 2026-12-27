import { describe, expect, it } from "vitest";
import {
  canPrint,
  contactListPath,
  nameCardsMessage,
  nameCardsPath,
  printMessage,
  readContactList,
  readNameCards,
} from "./printFlow";

const GROUP = "11111111-1111-4111-8111-111111111111";
const list = (entries: unknown[]) => ({ list: { groups: ["Group A"], churchName: "Grace", printedOn: "December 26, 2026", entries } });
const answering = (response: Response | Error) => (() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response))) as unknown as typeof fetch;

describe("the print screen's message and button", () => {
  it("asks for a group, with Print off, when none is checked", () => {
    expect(printMessage("idle", 0)?.text).toBe("Choose at least one group.");
    expect(canPrint("idle", 0)).toBe(false);
    expect(printMessage("idle", 1)).toBeNull();
    expect(canPrint("idle", 1)).toBe(true);
  });

  it("says the list is being made, with Print off", () => {
    expect(printMessage("making", 2)?.text).toBe("Making the contact list…");
    expect(canPrint("making", 2)).toBe(false);
  });

  it("uses the approved sentence for each outcome, and leaves Print on to try again", () => {
    expect(printMessage("empty", 1)?.text).toBe("No one in these groups is listed in the directory.");
    expect(printMessage("failed", 1)).toEqual({ text: "Couldn't make the contact list. Try again.", kind: "error" });
    expect(printMessage("offline", 1)).toEqual({
      text: "Couldn't make the contact list. Check your connection and try again.",
      kind: "error",
    });
    for (const status of ["empty", "failed", "offline"] as const) expect(canPrint(status, 1)).toBe(true);
  });
});

describe("readContactList", () => {
  it("asks the group's route for the checked groups", () => {
    expect(contactListPath(GROUP, ["a", "b"], true)).toBe(`/api/groups/${GROUP}/contact-list?groups=a,b`);
    expect(contactListPath(GROUP, ["a"], false)).toBe(`/api/groups/${GROUP}/contact-list?groups=a&photos=0`);
  });

  it("gives the list when there is one", async () => {
    const read = await readContactList(GROUP, [GROUP], true, answering(Response.json(list([{ id: "e1" }]))));
    expect(read).toEqual({ status: "ready", list: list([{ id: "e1" }]).list });
  });

  it("is empty when the list has no one", async () => {
    expect(await readContactList(GROUP, [GROUP], true, answering(Response.json(list([]))))).toEqual({ status: "empty" });
  });

  it.each([400, 401, 403, 404, 409, 429, 500])("is the one failed read for a %s", async (status) => {
    expect(await readContactList(GROUP, [GROUP], true, answering(new Response("no", { status })))).toEqual({ status: "failed" });
  });

  it("is a failed read for a 200 that is not the list", async () => {
    expect(await readContactList(GROUP, [GROUP], true, answering(new Response("<html>Sign in</html>")))).toEqual({ status: "failed" });
    expect(await readContactList(GROUP, [GROUP], true, answering(Response.json({})))).toEqual({ status: "failed" });
  });

  it("is the connection message when no answer came", async () => {
    expect(await readContactList(GROUP, [GROUP], true, answering(new TypeError("Failed to fetch")))).toEqual({ status: "offline" });
  });
});

describe("name cards", () => {
  it("have their own sentence for no one to print, and the contact list's for the rest", () => {
    expect(nameCardsMessage("empty", 1)).toEqual({ text: "There's no one in these groups to make cards for.", kind: "note" });
    for (const status of ["idle", "making", "failed", "offline"] as const) {
      expect(nameCardsMessage(status, 1)).toEqual(printMessage(status, 1));
    }
    expect(nameCardsMessage("empty", 0)).toEqual(printMessage("empty", 0));
  });

  it("are read from their own route, with the contact list's outcomes", async () => {
    const card = { name: "Ada Barnes", initials: "AB", photo: null, groups: [] };
    expect(nameCardsPath(GROUP, ["a", "b"])).toBe(`/api/groups/${GROUP}/name-cards?groups=a,b`);
    const read = (answer: Response | Error) => readNameCards(GROUP, [GROUP], answering(answer));
    expect(await read(Response.json({ cards: [card] }))).toEqual({ status: "ready", cards: [card] });
    expect(await read(Response.json({ cards: [] }))).toEqual({ status: "empty" });
    expect(await read(Response.json({}))).toEqual({ status: "failed" });
    expect(await read(new Response("<html>Sign in</html>"))).toEqual({ status: "failed" });
    expect(await read(new Response("no", { status: 409 }))).toEqual({ status: "failed" });
    expect(await read(new TypeError("Failed to fetch"))).toEqual({ status: "offline" });
  });
});
