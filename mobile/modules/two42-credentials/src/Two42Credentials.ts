import { requireOptionalNativeModule } from "expo";

export type SavePasswordResult = {
  /**
   * `saved`: the system says it is saved. `asked`: the system took the request, and doesn't say
   * what the person chose or whether anything opened. `declined`: the person refused.
   * `failed`: nothing was saved.
   */
  result: "saved" | "asked" | "declined" | "failed";
  /** For `failed`: the end of the error's domain and its number, never its text. */
  code?: string;
};

type NativeCredentials = {
  /** `title` names the entry; before iOS 26.2 the system has no place for one. */
  savePassword(domain: string, account: string, password: string, title: string): Promise<SavePasswordResult>;
};

/**
 * Saves a password for a web host to the phone's password app, as a sign-in
 * would. Null where the module isn't built in, which today is anything but
 * an iPhone; the app then shows how to add the key by hand.
 */
export const credentials: NativeCredentials | null = requireOptionalNativeModule<NativeCredentials>("Two42Credentials");
