import { requireOptionalNativeModule } from "expo";

type NativeCredentials = {
  savePassword(domain: string, account: string, password: string): Promise<"saved" | "not_saved">;
};

/**
 * Saves a password for a web host to the phone's password app, as a sign-in
 * would. Null where the module isn't built in, which today is anything but
 * an iPhone; the app then shows that the key wasn't saved.
 */
export const credentials: NativeCredentials | null = requireOptionalNativeModule<NativeCredentials>("Two42Credentials");
