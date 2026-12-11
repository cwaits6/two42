import { afterEach, describe, expect, it, vi } from "vitest";
import type { LookupAddress } from "node:dns";
import {
  assertAddressGuard,
  connectionLookup,
  guardedLookup,
  RefusedAddressError,
  safeFetch,
  socketFetch,
  type Sockets,
  testProviderAddress,
} from "./safeFetch";

function resolving(addresses: LookupAddress[]) {
  return (_host: string, _options: unknown, callback: (err: Error | null, a: LookupAddress[]) => void) =>
    callback(null, addresses);
}

describe("guardedLookup", () => {
  it("passes a name that resolves only to public addresses", () => {
    const callback = vi.fn();
    guardedLookup(resolving([{ address: "8.8.8.8", family: 4 }]))("rock.example.org", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "8.8.8.8", 4);
  });

  it("returns every address when asked for all", () => {
    const callback = vi.fn();
    const addresses = [
      { address: "8.8.8.8", family: 4 },
      { address: "2606:4700::1111", family: 6 },
    ];
    guardedLookup(resolving(addresses))("rock.example.org", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, addresses);
  });

  it.each([
    [[{ address: "10.0.0.5", family: 4 }]],
    [[{ address: "127.0.0.1", family: 4 }]],
    [[{ address: "169.254.169.254", family: 4 }]],
    [[{ address: "::1", family: 6 }]],
    [[{ address: "8.8.8.8", family: 4 }, { address: "192.168.1.1", family: 4 }]],
    [[]],
  ])("refuses a name resolving to %j", (addresses) => {
    const callback = vi.fn();
    guardedLookup(resolving(addresses))("rock.example.org", {}, callback);
    expect(callback.mock.calls[0][0]).toBeInstanceOf(RefusedAddressError);
  });

  it("passes on a resolver error", () => {
    const callback = vi.fn();
    const failure = new Error("ENOTFOUND");
    guardedLookup((_h, _o, cb) => cb(failure, []))("nowhere.example.org", {}, callback);
    expect(callback.mock.calls[0][0]).toBe(failure);
  });
});

describe("safeFetch", () => {
  it("refuses http", async () => {
    await expect(safeFetch("http://rock.example.org/api/People")).rejects.toBeInstanceOf(TypeError);
  });

  it("refuses a private address written as a literal, before any connection", async () => {
    await expect(safeFetch("https://10.0.0.5/api/People")).rejects.toBeInstanceOf(RefusedAddressError);
    await expect(safeFetch("https://[::1]/api/People")).rejects.toBeInstanceOf(RefusedAddressError);
  });
});

describe("safeFetch's methods", () => {
  it("refuses any method but GET and POST, before any connection", async () => {
    await expect(safeFetch("https://10.0.0.5/api/People", { method: "PUT" })).rejects.toThrow("Only GET and POST");
    await expect(safeFetch("https://10.0.0.5/api/People", { method: "DELETE" })).rejects.toThrow("Only GET and POST");
  });

  it("refuses a request body, before any connection", async () => {
    await expect(safeFetch("https://10.0.0.5/api/Workflows", { method: "POST", body: "{}" })).rejects.toThrow(
      "Request bodies aren't sent.",
    );
  });
});

describe("the test run's stand-in for a church's records", () => {
  const HOST = "rock.records-fake.test";
  const LOOPBACK: LookupAddress[] = [{ address: "127.0.0.1", family: 4 }];
  const PLATFORM = ["VERCEL", "VERCEL_ENV", "VERCEL_URL", "DENO_DEPLOYMENT_ID", "SB_EXECUTION_ID", "SB_REGION"];

  /** A process with none of the hosting platforms' variables, whatever the machine running the tests sets. */
  function process_(nodeEnv: string, host: string | undefined, extra: Record<string, string> = {}) {
    for (const name of PLATFORM) vi.stubEnv(name, undefined);
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("RECORDS_TEST_PROVIDER_HOST", host);
    for (const [name, value] of Object.entries(extra)) vi.stubEnv(name, value);
  }

  function lookedUp(hostname: string, addresses: LookupAddress[] = LOOPBACK) {
    const callback = vi.fn();
    connectionLookup(hostname, resolving(addresses))(hostname, {}, callback);
    return callback.mock.calls[0];
  }

  /** A socket transport that records where it connected and answers nothing. */
  function sockets(addresses: LookupAddress[] = LOOPBACK) {
    const connected: string[] = [];
    const conn = { read: () => Promise.resolve(null), write: (p: Uint8Array) => Promise.resolve(p.length), close() {} };
    const transport: Sockets = {
      resolve: () => Promise.resolve(addresses),
      connect: (address) => {
        connected.push(address);
        return Promise.resolve(conn);
      },
      startTls: () => Promise.resolve(conn),
    };
    return { transport, connected };
  }

  afterEach(() => vi.unstubAllEnvs());

  it("a production process refuses the named host, and every local address, on both transports", async () => {
    process_("production", HOST);
    expect(testProviderAddress(HOST)).toBeNull();
    expect(lookedUp(HOST)[0]).toBeInstanceOf(RefusedAddressError);
    const { transport, connected } = sockets();
    await expect(socketFetch(transport)(`https://${HOST}/api/People`)).rejects.toBeInstanceOf(RefusedAddressError);
    await expect(socketFetch(transport)("https://localhost/")).rejects.toBeInstanceOf(RefusedAddressError);
    expect(connected).toEqual([]);
    await expect(safeFetch("https://127.0.0.1/api/People")).rejects.toBeInstanceOf(RefusedAddressError);
    await expect(safeFetch("https://[::1]/api/People")).rejects.toBeInstanceOf(RefusedAddressError);
  });

  it.each(["development", "", "TEST", "test "])("NODE_ENV %j refuses the named host", (nodeEnv) => {
    process_(nodeEnv, HOST);
    expect(testProviderAddress(HOST)).toBeNull();
    expect(lookedUp(HOST)[0]).toBeInstanceOf(RefusedAddressError);
  });

  it.each(PLATFORM)("a test process on a hosting platform (%s) refuses the named host", (name) => {
    process_("test", HOST, { [name]: "1" });
    expect(testProviderAddress(HOST)).toBeNull();
    expect(lookedUp(HOST)[0]).toBeInstanceOf(RefusedAddressError);
  });

  it("a test process that names no host refuses", () => {
    process_("test", undefined);
    expect(testProviderAddress(HOST)).toBeNull();
    expect(lookedUp(HOST)[0]).toBeInstanceOf(RefusedAddressError);
  });

  it.each(["localhost", "rock.example.org", "127.0.0.1", "rock.records-fake.test.example.org", ".test", "test"])(
    "a host named %j, which isn't a .test name, is refused",
    (named) => {
      process_("test", named);
      expect(testProviderAddress(named)).toBeNull();
      expect(lookedUp(named)[0]).toBeInstanceOf(RefusedAddressError);
    },
  );

  it("only the host named is allowed, not another .test name", async () => {
    process_("test", HOST);
    expect(testProviderAddress("other.records-fake.test")).toBeNull();
    expect(lookedUp("other.records-fake.test")[0]).toBeInstanceOf(RefusedAddressError);
    const { transport, connected } = sockets();
    await expect(socketFetch(transport)("https://other.records-fake.test/")).rejects.toBeInstanceOf(RefusedAddressError);
    expect(connected).toEqual([]);
  });

  it("the named host is reached on loopback, whatever the name resolves to", async () => {
    process_("test", HOST);
    expect(testProviderAddress(HOST)).toEqual({ address: "127.0.0.1", family: 4 });
    expect(lookedUp(HOST, [{ address: "10.0.0.5", family: 4 }])).toEqual([null, "127.0.0.1", 4]);
    const all = vi.fn();
    connectionLookup(HOST)(HOST, { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [{ address: "127.0.0.1", family: 4 }]);
    const { transport, connected } = sockets([{ address: "10.0.0.5", family: 4 }]);
    await expect(socketFetch(transport)(`https://${HOST}:54390/api/People`)).rejects.toThrow("The response ended early.");
    expect(connected).toEqual(["127.0.0.1"]);
  });

  it("the named host still gets https only, no request body, and no literal local address", async () => {
    process_("test", HOST);
    await expect(safeFetch(`http://${HOST}/api/People`)).rejects.toThrow("Only https is allowed.");
    await expect(safeFetch(`https://${HOST}/api/People`, { method: "POST", body: "{}" })).rejects.toThrow(
      "Request bodies aren't sent.",
    );
    await expect(safeFetch("https://127.0.0.1/api/People")).rejects.toBeInstanceOf(RefusedAddressError);
    const { transport, connected } = sockets();
    await expect(socketFetch(transport)("https://localhost/")).rejects.toBeInstanceOf(RefusedAddressError);
    await expect(assertAddressGuard(socketFetch(transport))).resolves.toBeUndefined();
    expect(connected).toEqual([]);
  });
});
