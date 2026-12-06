import { describe, expect, it } from "vitest";
import { hashToken, isAccountRequestToken, mintToken } from "./accountRequests";

describe("account request tokens", () => {
  it("mints 64 lowercase hex characters, different each time", () => {
    const a = mintToken();
    const b = mintToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("hashes to sha-256 hex, which is not the token", () => {
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const token = mintToken();
    expect(hashToken(token)).not.toBe(token);
    expect(hashToken(token)).toBe(hashToken(token));
  });

  it("accepts only its own token shape", () => {
    expect(isAccountRequestToken(mintToken())).toBe(true);
    expect(isAccountRequestToken("abc")).toBe(false);
    expect(isAccountRequestToken(mintToken().toUpperCase())).toBe(false);
    expect(isAccountRequestToken(`${mintToken()}0`)).toBe(false);
    expect(isAccountRequestToken(null)).toBe(false);
  });
});
