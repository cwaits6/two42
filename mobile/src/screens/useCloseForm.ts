import { useRouter } from "expo-router";

/** Closes a form once its save lands. */
export function useCloseForm(): () => void {
  const router = useRouter();
  return () => router.back();
}
