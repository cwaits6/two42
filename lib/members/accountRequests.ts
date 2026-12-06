import { createHash, randomBytes } from "node:crypto";

/** The token in an emailed link. Only its hash is ever stored or compared. */
export function mintToken(): string {
  return randomBytes(32).toString("hex");
}

const TOKEN = /^[0-9a-f]{64}$/;

/** Whether a value has the shape of a token this module mints. */
export function isAccountRequestToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
