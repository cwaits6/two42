import { vi } from "vitest";

/** The settings answer Supabase Auth gives, for the tests of what passkeys show. */
export function stubAuthSettings(passkeys_enabled: unknown) {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ passkeys_enabled }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

/** A browser with Face ID or its like (`own`), or one that can only reach a phone (`phone`). */
export function stubPasskeyBrowser({ own = true, phone = false }: { own?: boolean; phone?: boolean } = {}) {
  const api = Object.assign(vi.fn(), {
    isUserVerifyingPlatformAuthenticatorAvailable: vi.fn(async () => own),
    getClientCapabilities: vi.fn(async () => ({ hybridTransport: phone })),
  });
  vi.stubGlobal("PublicKeyCredential", api);
  const credentials = { get: vi.fn(), create: vi.fn() };
  Object.defineProperty(navigator, "credentials", { value: credentials, configurable: true });
  return credentials;
}

export function removePasskeyBrowser() {
  vi.stubGlobal("PublicKeyCredential", undefined);
}

const bytes = (text: string) => new TextEncoder().encode(text).buffer;

/** What a browser gives for a used passkey, the extension's answer included if a page ever asked. */
export const usedPasskey = (id = "cred-1") => ({
  id,
  response: {
    clientDataJSON: bytes("client"),
    authenticatorData: bytes("data"),
    signature: bytes("sig"),
    userHandle: bytes("user"),
  },
  getClientExtensionResults: () => ({ secret: "never-sent" }),
});

export const madePasskey = (id = "cred-2") => ({
  id,
  response: { clientDataJSON: bytes("client"), attestationObject: bytes("att"), getTransports: () => ["internal"] },
  getClientExtensionResults: () => ({ secret: "never-sent" }),
});

/** Server options that also name an extension, which the website must never pass on. */
const EXTENSIONS = { extensions: { anything: { eval: { first: "c2FsdA" } } } };

type State = {
  passkeys: { id: string; name: string | null; created_at: string; last_used_at: string | null; opens_backup: boolean }[];
  deleted_opens_backup: boolean;
  offer_due: boolean;
};

export const onePasskey = (over: Partial<State["passkeys"][number]> = {}) => ({
  id: "p1",
  name: "Apple Passwords",
  created_at: "2026-12-01T12:00:00Z",
  last_used_at: null,
  opens_backup: false,
  ...over,
});

/** The Supabase client's passkey calls and the functions behind them, with a state a test can change. */
export function fakePasskeyClient(state: Partial<State> = {}) {
  const now: State = { passkeys: [], deleted_opens_backup: false, offer_due: false, ...state };
  const failing = new Set<string>();
  const answers = { claim: true as boolean, registered: true as boolean };
  const passkey = {
    startAuthentication: vi.fn(async () => ({
      data: { challenge_id: "c1", options: { challenge: "Y2hhbA", rpId: "app.two42.io", timeout: 1000, ...EXTENSIONS }, expires_at: 0 },
      error: null as object | null,
    })),
    verifyAuthentication: vi.fn(async (params: unknown) => {
      void params;
      return { data: {} as object | null, error: null as object | null };
    }),
    startRegistration: vi.fn(async () => ({
      data: {
        challenge_id: "c2",
        options: {
          challenge: "Y2hhbA",
          rp: { id: "app.two42.io", name: "two42" },
          user: { id: "dXNlcg", name: "ada@example.test", displayName: "ada@example.test" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          excludeCredentials: [{ type: "public-key", id: "b2xk" }],
          ...EXTENSIONS,
        },
        expires_at: 0,
      },
      error: null as object | null,
    })),
    verifyRegistration: vi.fn(async (params: unknown) => {
      void params;
      return { data: {} as object | null, error: null as object | null };
    }),
    delete: vi.fn(async ({ passkeyId }: { passkeyId: string }) => {
      if (failing.has("delete")) return { data: null, error: { code: "unexpected_failure", status: 500 } };
      now.passkeys = now.passkeys.filter((p) => p.id !== passkeyId);
      return { data: null, error: null as object | null };
    }),
  };
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    void args;
    if (failing.has(fn)) return { data: null, error: { code: "57014" } };
    if (fn === "own_passkey_state") return { data: structuredClone(now), error: null };
    if (fn === "passkey_offer_claim") return { data: answers.claim, error: null };
    return { data: answers.registered, error: null };
  });
  return { passkey, rpc, state: now, failing, answers };
}
