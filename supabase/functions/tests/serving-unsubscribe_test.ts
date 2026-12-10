// The link and headers that let a member without an account stop serving
// emails. The app verifies what this module mints (lib/serving/unsubscribe.ts).

import { assertEquals } from "jsr:@std/assert@1";
import {
  createUnsubscribeToken,
  servingUnsubscribeFor,
  servingUnsubscribeLinks,
  unsubscribeExpiry,
  UNSUBSCRIBE_TTL_DAYS,
} from "../_shared/serving-unsubscribe.ts";

const SECRET = "test-secret";
const WHO = { profileId: "profile-1", orgId: "org-1" };
const OPTS = { siteUrl: "https://two42.example", secret: SECRET, exp: 1_900_000_000 };

function decode(part: string): Uint8Array<ArrayBuffer> {
  const bin = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

Deno.test("the token names the person, the org and the action, signed with HMAC-SHA256 over the payload", async () => {
  const token = await createUnsubscribeToken(WHO, SECRET, 1_900_000_000);
  const [body, signature] = token.split(".");
  assertEquals(JSON.parse(new TextDecoder().decode(decode(body))), {
    v: 1,
    a: "unsub",
    p: "profile-1",
    o: "org-1",
    exp: 1_900_000_000,
  });
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  assertEquals(await crypto.subtle.verify("HMAC", key, decode(signature), new TextEncoder().encode(body)), true);
  assertEquals(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token), true);
});

Deno.test("the same person, org and expiry always make the same token, so a retried send has the same body", async () => {
  assertEquals(
    await createUnsubscribeToken(WHO, SECRET, 1_900_000_000),
    await createUnsubscribeToken(WHO, SECRET, 1_900_000_000),
  );
});

Deno.test("the link opens the page, and the one-click header posts to the route, both on the site's host", () => {
  assertEquals(servingUnsubscribeLinks("https://two42.example", "a.b"), {
    url: "https://two42.example/serving/go?token=a.b",
    headers: {
      "List-Unsubscribe": "<https://two42.example/api/serving/unsubscribe?token=a.b>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
});

Deno.test("only a member without an account gets the link", async () => {
  const given = await servingUnsubscribeFor({ ...WHO, hasLogin: false }, OPTS);
  assertEquals(given, servingUnsubscribeLinks(OPTS.siteUrl, await createUnsubscribeToken(WHO, SECRET, OPTS.exp)));
  for (const hasLogin of [true, null, undefined]) {
    assertEquals(await servingUnsubscribeFor({ ...WHO, hasLogin }, OPTS), null);
  }
});

Deno.test("no link is made without the secret", async () => {
  for (const secret of [undefined, null, ""]) {
    assertEquals(await servingUnsubscribeFor({ ...WHO, hasLogin: false }, { ...OPTS, secret }), null);
  }
});

Deno.test("the link lasts a year from the moment it is dated", () => {
  assertEquals(unsubscribeExpiry(Date.parse("2026-11-05T00:00:00Z")), 1793836800 + UNSUBSCRIBE_TTL_DAYS * 86400);
});
