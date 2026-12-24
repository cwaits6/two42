import { createBrowserClient } from "@supabase/ssr";
import { READS_CANCELLED_EVENTS } from "@/lib/supabase/cancelledEventsHeader";

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { global: { headers: READS_CANCELLED_EVENTS } }
  );
}
