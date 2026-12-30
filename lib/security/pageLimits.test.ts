import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { unstable_doesMiddlewareMatch, unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import { config as proxyConfig } from "@/proxy";
import { ASSET_PATH_CSP, PASSKEY_PAGES, contentSecurityPolicy } from "./pageLimits";

const PRODUCTION = "https://abc.supabase.co";
const policy = (options: { supabaseUrl?: string; dev?: boolean } = {}) =>
  contentSecurityPolicy({ nonce: "N", supabaseUrl: PRODUCTION, dev: false, ...options }).split("; ");
const directive = (name: string, options?: Parameters<typeof policy>[0]) =>
  policy(options).find((d) => d.startsWith(`${name} `));

describe("contentSecurityPolicy", () => {
  it("lists exactly what a page may load and send to in production", () => {
    expect(policy()).toEqual([
      "default-src 'self'",
      "script-src 'self' 'nonce-N'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://img.youtube.com https://abc.supabase.co",
      "font-src 'self' data:",
      "connect-src 'self' https://abc.supabase.co wss://abc.supabase.co",
      "frame-src https://www.youtube-nocookie.com",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "worker-src 'none'",
      "manifest-src 'self'",
    ]);
  });

  it("adds only this computer, and React's eval, in development", () => {
    const local = { supabaseUrl: "http://127.0.0.1:54321", dev: true };
    expect(policy(local)).toEqual([
      "default-src 'self'",
      "script-src 'self' 'nonce-N' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://img.youtube.com http://127.0.0.1:54321 http://127.0.0.1:* http://localhost:*",
      "font-src 'self' data:",
      "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321 http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*",
      "frame-src https://www.youtube-nocookie.com",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "worker-src 'none'",
      "manifest-src 'self'",
    ]);
  });

  it.each([
    ["a staging project", "https://staging-ref.supabase.co", "https://staging-ref.supabase.co wss://staging-ref.supabase.co"],
    ["a custom domain with a path", "https://db.church.example/", "https://db.church.example wss://db.church.example"],
    ["a local stack in a production build", "http://127.0.0.1:54321", "http://127.0.0.1:54321 ws://127.0.0.1:54321"],
  ])("allows %s and no other", (_name, supabaseUrl, sources) => {
    expect(directive("connect-src", { supabaseUrl })).toBe(`connect-src 'self' ${sources}`);
    expect(directive("img-src", { supabaseUrl })).toBe(
      `img-src 'self' data: blob: https://img.youtube.com ${sources.split(" ")[0]}`
    );
  });

  it.each([undefined, "", "not an address", "javascript:alert(1)", "data:text/plain,x"])(
    "adds nothing, and never a wildcard, for the address %j",
    (supabaseUrl) => {
      expect(directive("connect-src", { supabaseUrl })).toBe("connect-src 'self'");
      expect(directive("img-src", { supabaseUrl })).toBe("img-src 'self' data: blob: https://img.youtube.com");
    }
  );
});

describe("the headers next.config.ts sets", () => {
  const LIMITED =
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(), publickey-credentials-create=()";

  it("lets no page ask for a passkey, or for the other features two42 doesn't use, unless named below", async () => {
    const [every] = await nextConfig.headers!();
    expect(every.source).toBe("/:path*");
    expect(every.headers).toContainEqual({ key: "Permissions-Policy", value: LIMITED });
  });

  it.each([
    ["/login", "get"],
    ["/add-passkey", "create"],
    ["/settings/passkeys", "create"],
  ])("lets %s alone use a passkey, to %s one", async (url, use) => {
    const { headers } = await unstable_getResponseFromNextConfig({ url, nextConfig });
    expect(headers.get("Permissions-Policy")).toBe(LIMITED.replace(`credentials-${use}=()`, `credentials-${use}=(self)`));
  });

  it("names those three addresses and no others", () => {
    expect(Object.keys(PASSKEY_PAGES)).toEqual(["/login", "/add-passkey", "/settings/passkeys"]);
  });

  it.each(["/", "/settings", "/login/x", "/settings/passkeys/x", "/dashboard", "/forgot-password"])(
    "lets %s use none",
    async (url) => {
      const { headers } = await unstable_getResponseFromNextConfig({ url, nextConfig });
      expect(headers.get("Permissions-Policy")).toBe(LIMITED);
    }
  );

  it("gives a page whose address ends like a picture's a policy that loads no script and sends nothing", async () => {
    const assets = (await nextConfig.headers!()).at(-1)!;
    expect(assets.headers).toEqual([{ key: "Content-Security-Policy", value: ASSET_PATH_CSP }]);
    expect(ASSET_PATH_CSP).toBe(
      "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
  });

  // An ending the middleware skips and this one misses would be a page with no policy.
  it("covers every ending the middleware skips", async () => {
    const endings = (pattern: string) => pattern.match(/\(\?:([a-z|]+)\)/)![1].split("|").sort();
    const assets = (await nextConfig.headers!()).at(-1)!;
    expect(endings(assets.source)).toEqual(endings(proxyConfig.matcher[0]));
  });

  // Exactly one of the two sets a policy, so no address has none and none has both.
  it.each([
    ["/x.png", ASSET_PATH_CSP],
    ["/join/x.png", ASSET_PATH_CSP],
    ["/g/a/b.webp", ASSET_PATH_CSP],
    ["/g/a/calendar/b.jpeg", ASSET_PATH_CSP],
    ["/", null],
    ["/login", null],
    ["/join/png", null],
    ["/join/x.png/y", null],
  ])("gives %s one policy, from here or from the middleware", async (url, fromConfig) => {
    const { headers } = await unstable_getResponseFromNextConfig({ url, nextConfig });
    expect(headers.get("Content-Security-Policy")).toBe(fromConfig);
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url })).toBe(fromConfig === null);
  });
});

describe("the retired browser key", () => {
  it("is named by no website file and no setup example", () => {
    const files = execFileSync("git", ["ls-files", "-z", "app", "components", "lib", ".env.example"], { encoding: "utf8" })
      .split("\0")
      .filter((file) => file && file !== "lib/security/pageLimits.test.ts");
    const naming = files.filter((file) => {
      try {
        return readFileSync(file, "utf8").includes("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY");
      } catch {
        return false;
      }
    });
    expect(naming).toEqual([]);
  });
});
