import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { addMemberToHousehold, removeHouseholdPerson, searchMembersToAdd } from "./householdWrites";
import type { Viewer } from "./types";

const PERSON = "a0000000-0000-0000-0000-000000000130";

function clientWith(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, contentType = "application/json") {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(body, { status, headers: { "Content-Type": contentType } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const SIGN_IN_PAGE = "<!doctype html><title>Sign in</title>";

describe("searchMembersToAdd", () => {
  it("searches as the member with their token and keeps only the fields the app shows", async () => {
    const fetchMock = respond(
      200,
      JSON.stringify({ data: [{ id: PERSON, first_name: "Sam", last_name: "Rivers", avatar_url: "https://signed", email: null }] }),
    );
    await expect(searchMembersToAdd(clientWith("token"), " Sam ")).resolves.toEqual([
      { id: PERSON, first_name: "Sam", last_name: "Rivers", preferred_name: null, suffix: null, email: null },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/household\/search-members\?q=Sam$/);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("asks nothing for fewer than two characters", async () => {
    const fetchMock = respond(200, "{}");
    await expect(searchMembersToAdd(clientWith("token"), "S")).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails on the sign-in page a refused request is redirected to", async () => {
    respond(200, SIGN_IN_PAGE, "text/html");
    await expect(searchMembersToAdd(clientWith("token"), "Sam")).rejects.toBeInstanceOf(ReadError);
  });

  it("fails without a session", async () => {
    await expect(searchMembersToAdd(clientWith(null), "Sam")).rejects.toBeInstanceOf(ReadError);
  });

  it("gives up on a request that never answers", async () => {
    jest.useFakeTimers();
    try {
      global.fetch = jest.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
          ),
      ) as unknown as typeof fetch;
      const search = searchMembersToAdd(clientWith("token"), "Sam");
      const outcome = expect(search).rejects.toBeInstanceOf(ReadError);
      await jest.advanceTimersByTimeAsync(20_000);
      await outcome;
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("addMemberToHousehold", () => {
  const add = (token: string | null = "token") => addMemberToHousehold(clientWith(token), PERSON, "spouse");

  it("succeeds only when the web app answers with the person it added", async () => {
    const fetchMock = respond(200, JSON.stringify({ data: { profile_id: PERSON, family_id: "f1", relationship: "spouse" } }));
    await expect(add()).resolves.toEqual({ ok: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ profile_id: PERSON, relationship: "spouse" });

    respond(200, JSON.stringify({ data: { profile_id: "someone else" } }));
    await expect(add()).resolves.toMatchObject({ ok: false });
  });

  it.each(["spouse", "primary", "child", "parent", "sibling", "other"] as const)("sends %s with the person", async (relationship) => {
    const fetchMock = respond(200, JSON.stringify({ data: { profile_id: PERSON, family_id: "f1", relationship } }));
    await expect(addMemberToHousehold(clientWith("token"), PERSON, relationship)).resolves.toEqual({ ok: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ profile_id: PERSON, relationship });
  });

  it("fails on the sign-in page a refused request is redirected to", async () => {
    respond(200, SIGN_IN_PAGE, "text/html");
    await expect(add()).resolves.toEqual({ ok: false, message: "Couldn't add them to your household. Try again." });
  });

  it("says when they are already in a household", async () => {
    respond(409, JSON.stringify({ error: "This member is already in a household." }));
    await expect(add()).resolves.toEqual({
      ok: false,
      message: "They're already in a household. Ask a church admin to move them.",
    });
  });

  it("asks the member to sign in again without a session", async () => {
    await expect(add(null)).resolves.toEqual({
      ok: false,
      message: "Couldn't add them to your household. Sign in again, then try again.",
    });
  });
});

describe("removeHouseholdPerson", () => {
  const viewer = { userId: "u1", orgId: "o1" } as Viewer;

  function deleteClient(rows: unknown[]) {
    const filters: [string, unknown][] = [];
    const chain = {
      eq: (column: string, value: unknown) => (filters.push([column, value]), chain),
      is: (column: string, value: unknown) => (filters.push([column, value]), chain),
      select: async () => ({ data: rows, error: null }),
    };
    const client = { from: () => ({ delete: () => chain }) } as unknown as SupabaseClient;
    return { client, filters };
  }

  it("removes only an unclaimed person of this household in the member's church", async () => {
    const { client, filters } = deleteClient([{ id: "p1" }]);
    await expect(removeHouseholdPerson(client, viewer, "f1", "p1", "Eli")).resolves.toEqual({ ok: true });
    expect(filters).toEqual([
      ["org_id", "o1"],
      ["family_id", "f1"],
      ["id", "p1"],
      ["claimed_profile_id", null],
    ]);
  });

  it("fails when nothing was removed", async () => {
    const { client } = deleteClient([]);
    await expect(removeHouseholdPerson(client, viewer, "f1", "p1", "Eli")).resolves.toEqual({
      ok: false,
      message: "Couldn't remove Eli. Try again.",
    });
  });
});
