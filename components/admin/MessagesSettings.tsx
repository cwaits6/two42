"use client";

import { useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSettingSave } from "@/components/admin/useSettingSave";

interface MessagesSettingsProps {
  /** The caller's own org, as RLS returned it; never an id the browser typed. */
  orgId: string;
  messagesOn: boolean;
}

/** Church admin control for whether members can send direct messages and use chats. */
export function MessagesSettings({ orgId, messagesOn }: MessagesSettingsProps) {
  const supabase = useMemo(() => createClient(), []);
  const { value: on, saving, save } = useSettingSave(messagesOn, {
    write: async (next) => {
      const { data, error } = await supabase
        .from("organizations")
        .update({ messages_enabled: next })
        .eq("id", orgId)
        .select("messages_enabled");
      return !error && (data?.length ?? 0) > 0;
    },
    saved: (next) => (next ? "Messages are now on." : "Messages are now off."),
    action: "update the setting",
  });

  return (
    <div className="rounded-2xl border border-border bg-card px-5">
      <div className="flex items-start justify-between gap-4 py-4">
        <div>
          <Label htmlFor="messages-enabled" className="text-base">
            Messages
          </Label>
          <p className="mt-1 text-base text-muted-foreground">
            Lets members send direct messages and use chats in the phone app. When off, nobody can send a message.
          </p>
        </div>
        <Switch id="messages-enabled" className="mt-0.5 shrink-0" checked={on} disabled={saving} onCheckedChange={save} />
      </div>
    </div>
  );
}
