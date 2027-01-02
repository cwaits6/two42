import { Platform } from "react-native";

/** The live region of words `useReadOutOnAndroid` also reads: none on Android, where TalkBack could say them twice. */
export const besideReadOut = () => (Platform.OS === "android" ? undefined : ("polite" as const));
