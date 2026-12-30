import { createHmac } from "crypto";

import type { NativeCredentials } from "../../../modules/two42-credentials";

import { createPasskeys, type PasskeyDeps } from "./passkey";

const HOST = "app.two42.io";

/**
 * A password app and a sign-in server for unit tests. The app keeps its passkeys on every phone the
 * person signs in to it on, and each gives its own secret for a salt, the same every time.
 */
export function fakePasskeys() {
  const kept = new Set<string>();
  const registered: string[] = [];
  /** Everything the server was sent. */
  const sent: unknown[] = [];
  /** Every secret given. */
  const secrets: Buffer[] = [];
  const behaves = {
    /** When the app gives the secret. */
    secret: "always" as "always" | "on_use" | "never",
    /** The next answers from the phone, in place of its own. */
    next: [] as ({ result: "declined" | "busy" } | { result: "failed"; code: string } | Error)[],
    /** While set, what the server answers. */
    server: null as { name: string; status: number; code?: string } | null,
    /** While set, what the server answers only when a new passkey is saved. */
    save: null as { name: string; status: number; code?: string } | null,
    /** While set, whether the server can say it knows a passkey. */
    lookup: true,
    rpId: HOST,
  };
  let made = 0;
  const secretOf = (id: string, salt: string) => {
    const secret = createHmac("sha256", id).update(Buffer.from(salt, "base64url")).digest();
    secrets.push(secret);
    return secret.toString("base64url");
  };
  const instead = () => {
    const answer = behaves.next.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const native = {
    available: jest.fn(() => true),
    signIn: jest.fn<ReturnType<NativeCredentials["signIn"]>, Parameters<NativeCredentials["signIn"]>>(async (_host, challenge, salt) => {
      const answer = instead();
      if (answer) return answer;
      // The newest one the password app has, whoever it belongs to and whether or not the server still knows it.
      const id = [...kept].at(-1);
      if (!id) return { result: "declined" };
      return {
        result: "ok",
        id,
        clientDataJSON: Buffer.from(JSON.stringify({ challenge })).toString("base64url"),
        authenticatorData: "YXV0aA",
        signature: "c2ln",
        userHandle: "dXNlcg",
        ...(behaves.secret === "never" ? {} : { secret: secretOf(id, salt) }),
      };
    }),
    createPasskey: jest.fn<ReturnType<NativeCredentials["createPasskey"]>, Parameters<NativeCredentials["createPasskey"]>>(
      async (_host, challenge, _userId, _name, salt, exclude) => {
        const answer = instead();
        if (answer) return answer;
        if (exclude.some((id) => kept.has(id))) return { result: "excluded" };
        made += 1;
        const id = Buffer.from(`passkey-${made}`).toString("base64url");
        kept.add(id);
        return {
          result: "ok",
          id,
          clientDataJSON: Buffer.from(JSON.stringify({ challenge })).toString("base64url"),
          attestationObject: "YXR0",
          secretSupported: behaves.secret !== "never",
          ...(behaves.secret === "always" ? { secret: secretOf(id, salt) } : {}),
        };
      },
    ),
    usePasskey: jest.fn<ReturnType<NativeCredentials["usePasskey"]>, Parameters<NativeCredentials["usePasskey"]>>(
      async (_host, _challenge, salt, allow) => {
        const answer = instead();
        if (answer) return answer;
        const id = allow.find((one) => kept.has(one));
        // With none of them here, the phone offers another device, and closing that is a cancel.
        if (!id) return { result: "declined" };
        return { result: "ok", id, ...(behaves.secret === "never" ? {} : { secret: secretOf(id, salt) }) };
      },
    ),
  };
  const auth = {
    startAuthentication: jest.fn(async () => {
      if (behaves.server) return { data: null, error: behaves.server };
      return { data: { challenge_id: "c2", options: { challenge: "Y2hhbGxlbmdl", rpId: behaves.rpId }, expires_at: 0 }, error: null };
    }),
    verifyAuthentication: jest.fn(async (params: { credential: { id: string } }) => {
      sent.push(params);
      const refusal = behaves.server ?? behaves.save;
      if (refusal) return { data: null, error: refusal };
      if (!registered.includes(params.credential.id)) {
        return { data: null, error: { name: "AuthApiError", status: 400, code: "webauthn_verification_failed" } };
      }
      return { data: { session: {}, user: {} }, error: null };
    }),
    startRegistration: jest.fn(async () => {
      if (behaves.server) return { data: null, error: behaves.server };
      const options = {
        rp: { id: behaves.rpId, name: "two42" },
        user: { id: "dXNlcg", name: "ann@example.test", displayName: "ann@example.test" },
        challenge: "Y2hhbGxlbmdl",
        ...(registered.length > 0 ? { excludeCredentials: registered.map((id) => ({ type: "public-key", id })) } : {}),
      };
      return { data: { challenge_id: "c1", options, expires_at: 0 }, error: null };
    }),
    verifyRegistration: jest.fn(async (params: { credential: { id: string } }) => {
      sent.push(params);
      const refusal = behaves.server ?? behaves.save;
      if (refusal) return { data: null, error: refusal };
      registered.push(params.credential.id);
      return { data: { id: "p1", created_at: "" }, error: null };
    }),
  };
  const passkeys = (more: Partial<PasskeyDeps> = {}) =>
    createPasskeys({ native, host: HOST, auth: () => auth as unknown as ReturnType<PasskeyDeps["auth"]>, registered: async (id) => (behaves.lookup ? registered.includes(id) : null), random: (n) => new Uint8Array(n).fill(3), later: () => () => undefined, ...more });
  return { native, auth, behaves, kept, registered, sent, secrets, passkeys };
}
