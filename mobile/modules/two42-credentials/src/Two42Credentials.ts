import { requireOptionalNativeModule } from "expo";

/** Neither a passkey nor a secret came back. `code` is a fixed word, or the error's domain and number, never its text. */
export type PasskeyStopped = { result: "declined" } | { result: "busy" } | { result: "failed"; code: string };

/** Ids and byte values are base64url. `secret` is absent when the password app didn't give it. */
export type PasskeyMade = {
  result: "ok";
  id: string;
  clientDataJSON: string;
  attestationObject: string;
  secretSupported: boolean;
  secret?: string;
};

export type PasskeyUsed = { result: "ok"; id: string; secret?: string };

/** What the server checks to sign the person in, and the secret when the password app gave it. */
export type PasskeySignedIn = {
  result: "ok";
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  userHandle: string;
  secret?: string;
};

/** What an iPhone or iPad unlocks with. */
export type Biometry = "face" | "touch";

export type NativeCredentials = {
  /** Never prompts. Null when the phone has neither. Android has no such function: it can't tell which one it will ask for. */
  biometry?(): Biometry | null;
  /** Whether this phone can make and use a passkey at all. */
  available(): boolean;
  /** `excluded` when one of the `exclude` passkeys is already in the person's password app. */
  createPasskey(
    host: string,
    challenge: string,
    userId: string,
    name: string,
    salt: string,
    exclude: string[],
    /** Whether a passkey is of no use without its secret, so a phone that can never give one makes none. */
    secretNeeded: boolean,
  ): Promise<PasskeyMade | PasskeyStopped | { result: "excluded" }>;
  /** Uses one of the `allow` passkeys, for its secret. */
  usePasskey(host: string, challenge: string, salt: string, allow: string[]): Promise<PasskeyUsed | PasskeyStopped>;
  /** Uses any passkey the person has for the host, to sign in, and asks for its secret in the same request. */
  signIn(host: string, challenge: string, salt: string): Promise<PasskeySignedIn | PasskeyStopped>;
};

/** Makes and uses the person's passkey. Null in a build without the module. */
export const credentials: NativeCredentials | null = requireOptionalNativeModule<NativeCredentials>("Two42Credentials");
