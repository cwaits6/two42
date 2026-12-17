import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pickPromotion, serviceAccountAssertion } from "./play-promote.mjs";

const release = (name, versionCodes, status = "completed") => ({ name, versionCodes, status });

describe("pickPromotion", () => {
  const internal = [release("42 (1.2.0)", ["42"])];

  it("promotes the build named for the version", () => {
    expect(pickPromotion({ version: "1.2.0", internal, production: [release("41 (1.1.0)", ["41"])] })).toEqual({
      action: "promote",
      versionCodes: ["42"],
      name: "42 (1.2.0)",
    });
  });

  it("finds a build whose release is named with the version alone", () => {
    expect(pickPromotion({ version: "1.2.0", internal: [release("1.2.0", ["42"])], production: [] })).toMatchObject({
      action: "promote",
    });
  });

  it("promotes into an empty production track", () => {
    expect(pickPromotion({ version: "1.2.0", internal, production: undefined })).toMatchObject({ action: "promote" });
  });

  it("does nothing when production already has that build", () => {
    expect(pickPromotion({ version: "1.2.0", internal, production: [release("42 (1.2.0)", ["42"])] })).toMatchObject({
      action: "none",
    });
  });

  it("never replaces a newer build in production", () => {
    expect(pickPromotion({ version: "1.2.0", internal, production: [release("50 (1.3.0)", ["50"])] })).toMatchObject({
      action: "none",
    });
  });

  it("ignores a newer draft on the production track", () => {
    const production = [release("41 (1.1.0)", ["41"]), release("50 (1.3.0)", ["50"], "draft")];
    expect(pickPromotion({ version: "1.2.0", internal, production })).toMatchObject({ action: "promote" });
  });

  it("does nothing when internal testing has no build for the version", () => {
    expect(pickPromotion({ version: "1.3.0", internal, production: [] })).toMatchObject({ action: "none" });
    expect(pickPromotion({ version: "1.2.0", internal: undefined, production: [] })).toMatchObject({ action: "none" });
  });

  it("does not match a version that only ends the same way", () => {
    expect(pickPromotion({ version: "1.2.0", internal: [release("77 (11.2.0)", ["77"])], production: [] })).toMatchObject({
      action: "none",
    });
  });

  it("leaves a draft alone", () => {
    expect(
      pickPromotion({ version: "1.2.0", internal: [release("42 (1.2.0)", ["42"], "draft")], production: [] }),
    ).toMatchObject({ action: "none" });
  });

  it("refuses anything but a version number", () => {
    expect(pickPromotion({ version: "latest", internal, production: [] })).toMatchObject({ action: "none" });
  });
});

describe("serviceAccountAssertion", () => {
  it("signs a five-minute request for the publishing scope", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const now = Date.parse("2026-12-16T12:00:00Z");
    const assertion = serviceAccountAssertion({
      clientEmail: "release@example.iam.gserviceaccount.com",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }),
      now,
    });
    const [head, claims, signature] = assertion.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
      iss: "release@example.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: "https://oauth2.googleapis.com/token",
      iat: now / 1000,
      exp: now / 1000 + 300,
    });
    expect(createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(publicKey, signature, "base64url")).toBe(true);
  });
});
