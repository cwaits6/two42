"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

export function GroupChatCard({ enabled, onChange }: { enabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl font-bold text-foreground">Group chat</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="chat_enabled" className="text-lg font-medium text-foreground">
            Group chat
          </Label>
          <Switch
            id="chat_enabled"
            className="shrink-0"
            checked={enabled}
            aria-describedby="chat_enabled_help"
            onCheckedChange={onChange}
          />
        </div>
        <div id="chat_enabled_help" className="space-y-2 text-base text-muted-foreground">
          <p>
            Gives everyone in the group one chat in the two42 app. Turning it off hides the chat and stops new
            messages; the messages already sent are kept and show again when you turn it back on.
          </p>
          <p>New members see messages from when they joined.</p>
        </div>
      </CardContent>
    </Card>
  );
}
