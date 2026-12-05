import assert from "node:assert/strict";
import { test } from "node:test";
import { RockRequestError, assertLoopback, createRockClient, odataString } from "./rock-rest.mjs";

test("only a Rock on this machine is accepted", () => {
  for (const url of ["http://127.0.0.1:8080/", "http://localhost/", "http://[::1]:8080/"]) {
    assert.doesNotThrow(() => assertLoopback(url), url);
  }
  for (const url of [
    "https://rock.rocksolidchurchdemo.com/",
    "http://127.0.0.1.example.com/",
    "http://10.0.0.5/",
    "http://rock.internal:8080/",
    "ftp://127.0.0.1/",
    "http://user:pass@127.0.0.1/",
    "not a url",
  ]) {
    assert.throws(() => assertLoopback(url), url);
  }
});

test("a client cannot be made for another host, so nothing is ever sent there", () => {
  let called = false;
  const fetcher = async () => {
    called = true;
    return new Response("[]");
  };
  assert.throws(() => createRockClient({ baseUrl: "https://rock.rocksolidchurchdemo.com/", key: "k", fetcher }));
  assert.equal(called, false);
});

test("the key goes in the header, redirects are not followed, and an error never repeats the key", async () => {
  const seen = [];
  const fetcher = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ Message: "The key secret-key-123 is refused." }), { status: 401 });
  };
  const rock = createRockClient({ baseUrl: "http://127.0.0.1:8080/", key: "secret-key-123", fetcher });
  const error = await rock.expect([200], "GET", "/api/People", { query: { $top: "1" } }).catch((e) => e);
  assert.ok(error instanceof RockRequestError);
  assert.equal(error.status, 401);
  assert.equal(error.message, "GET /api/People answered 401: The key *** is refused.");
  assert.equal(seen[0].init.headers["Authorization-Token"], "secret-key-123");
  assert.equal(seen[0].init.redirect, "manual");
  assert.equal(seen[0].url.href, "http://127.0.0.1:8080/api/People?%24top=1");
  assert.ok(!seen[0].url.href.includes("secret-key-123"));
});

test("a request with no body sends none, so a write probe can create nothing", async () => {
  let sent;
  const fetcher = async (_url, init) => {
    sent = init;
    return new Response(null, { status: 401 });
  };
  const rock = createRockClient({ baseUrl: "http://127.0.0.1:8080/", key: "k", fetcher });
  assert.equal((await rock.request("POST", "/api/People")).status, 401);
  assert.equal(sent.body, undefined);
  assert.equal(sent.headers["Content-Type"], undefined);
});

test("a quote in a name cannot end an OData string", () => {
  assert.equal(odataString("O'Neil"), "'O''Neil'");
});
