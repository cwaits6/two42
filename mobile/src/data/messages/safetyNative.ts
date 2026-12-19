import type { SupabaseClient } from "@supabase/supabase-js";
import { File } from "expo-file-system";

import { createSupabaseSafety, type MessagesSafetyBackend } from "./safety";

export function createNativeSafety(client: SupabaseClient): MessagesSafetyBackend {
  return createSupabaseSafety(client, (uri) => new File(uri).bytes());
}
