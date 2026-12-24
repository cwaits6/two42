"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

export function SupperClubCard({
  enabled,
  onChange,
  aboutHosting,
  onAboutHostingChange,
}: {
  enabled: boolean;
  onChange: (next: boolean) => void;
  aboutHosting: string;
  onAboutHostingChange: (next: string) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl font-bold text-foreground">Supper club</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="supper_club_enabled" className="text-lg font-medium text-foreground">
            Supper club
          </Label>
          <Switch
            id="supper_club_enabled"
            className="shrink-0"
            checked={enabled}
            onCheckedChange={onChange}
          />
        </div>
        <p className="text-base text-muted-foreground">
          Adds the Supper club page to the group&apos;s menu. Turning it off hides the page and keeps every rotation.
        </p>
        {enabled && (
          <div className="space-y-2">
            <Label htmlFor="supper_about_hosting" className="text-base">
              About hosting
            </Label>
            <Textarea
              id="supper_about_hosting"
              value={aboutHosting}
              onChange={(e) => onAboutHostingChange(e.target.value)}
              rows={6}
              maxLength={2000}
              className="text-base"
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
