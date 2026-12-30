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

export type NativeCredentials = {
  /** `excluded` when one of the `exclude` passkeys is already in the person's password app. */
  createPasskey(
    host: string,
    challenge: string,
    userId: string,
    name: string,
    salt: string,
    exclude: string[],
  ): Promise<PasskeyMade | PasskeyStopped | { result: "excluded" }>;
  /** Uses one of the `allow` passkeys, for its secret. */
  usePasskey(host: string, challenge: string, salt: string, allow: string[]): Promise<PasskeyUsed | PasskeyStopped>;
};

/** Makes and uses the person's passkey. Null in a build without the module. */
export const credentials: NativeCredentials | null = requireOptionalNativeModule<NativeCredentials>("Two42Credentials");
