import { Share } from "react-native";

/** Offers a file on this phone in the share sheet; ends once the sheet closes. */
export async function shareFile(uri: string): Promise<void> {
  await Share.share({ url: uri });
}
