import { shareAsync } from "expo-sharing";

/** The iPhone's shareFile: React Native's own share sheet on Android takes text and leaves a file out without an error. */
export async function shareFile(uri: string): Promise<void> {
  await shareAsync(uri);
}
