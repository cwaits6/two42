"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { failureMessage } from "@/lib/errorCopy";
import { logError } from "@/lib/log";
import {
  ANNOUNCEMENT_NOTICES,
  EVENT_NOTICES,
  EVENT_NOTICES_HELP,
  FAMILY_NOTICES,
  isOnProfile,
  NOTICE_SAVE_ACTION,
  SERVING_NOTICES,
  SERVING_NOTICES_HEADING,
  switchName,
  type NoticeChoice,
  type NoticeChoices,
  type NoticeRow,
} from "@/lib/notifications/choices";

interface NotificationsCardProps {
  userId: string;
  initial: NoticeChoices;
}

const COLUMNS = "grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem] items-center gap-x-2 sm:grid-cols-[minmax(0,1fr)_5rem_5rem]";

export function NotificationsCard({ userId, initial }: NotificationsCardProps) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const supabase = createClient();

  // The switches are disabled while a save is pending, so updates can't
  // overlap and a stale response can't clobber a newer selection.
  const handleChange = async (choice: NoticeChoice, next: boolean) => {
    setSaving(true);
    setValues((v) => ({ ...v, [choice]: next }));
    // A write the RLS policy filters out matches zero rows without an error.
    const { data, error } = isOnProfile(choice)
      ? await supabase.from("profiles").update({ [choice]: next }).eq("id", userId).select("id")
      : await supabase.from("notification_choices").update({ [choice]: next }).eq("profile_id", userId).select("profile_id");
    if (error || !data?.length) {
      if (error) logError("Failed to save the notification setting", error, { route: "/settings" });
      setValues((v) => ({ ...v, [choice]: !next }));
      toast.error(failureMessage(NOTICE_SAVE_ACTION));
    }
    setSaving(false);
  };

  const control = (row: NoticeRow, channel: "Push" | "Email", choice: NoticeChoice | undefined) => (
    // The label makes the whole cell the target.
    <label className="flex min-h-12 items-center justify-center has-disabled:cursor-default">
      {choice && (
        <Switch
          id={choice}
          aria-label={switchName(row, channel)}
          checked={values[choice]}
          onCheckedChange={(next) => handleChange(choice, next)}
          disabled={saving}
        />
      )}
    </label>
  );

  const rows = (notices: readonly NoticeRow[]) =>
    notices.map((row) => (
      <li key={row.label} className="py-2">
        <div className={COLUMNS}>
          <span className="text-base font-semibold text-foreground">{row.label}</span>
          {control(row, "Push", row.push)}
          {control(row, "Email", row.email)}
        </div>
        {row.help && <p className="max-w-prose pb-1 text-base text-muted-foreground">{row.help}</p>}
      </li>
    ));

  // Each heading carries the column heads, so they stay in view down a long list on a phone.
  const section = (id: string, heading: string, notices: readonly NoticeRow[]) => (
    <>
      <div className={`${COLUMNS} mt-6`}>
        <h3 id={id} className="text-xl">
          {heading}
        </h3>
        <span aria-hidden="true" className="text-center text-base font-semibold text-foreground">
          Push
        </span>
        <span aria-hidden="true" className="text-center text-base font-semibold text-foreground">
          Email
        </span>
      </div>
      <ul aria-labelledby={id} className="divide-y divide-border">
        {rows(notices)}
      </ul>
    </>
  );

  return (
    <Card>
      <CardContent className="pt-6">
        <h2 className="mb-2 text-2xl">Notifications</h2>
        <p className="mb-4 text-base text-muted-foreground">Saved as soon as you change it.</p>
        <p className="max-w-prose text-base text-muted-foreground">{EVENT_NOTICES_HELP}</p>
        {section("event-notices", "Events", EVENT_NOTICES)}
        {section("serving-notices", SERVING_NOTICES_HEADING, SERVING_NOTICES)}
        <ul className="mt-6 divide-y divide-border border-t-2 border-border pt-2">{rows([...ANNOUNCEMENT_NOTICES, ...FAMILY_NOTICES])}</ul>
      </CardContent>
    </Card>
  );
}
