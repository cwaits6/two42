"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createClient } from "@/lib/supabase/client";

/** `hiddenCount`: people on the team whose names the leader can't see. */
export type PrayerTeamOption = { id: string; name: string; memberNames: string[]; hiddenCount: number };

interface PrayerTeamCardProps {
  groupId: string;
  teams: PrayerTeamOption[];
  /** The group's prayer team; null when it is off. */
  currentId: string | null;
  teamsHref: string;
}

/** Saves on its own: the prayer team switch is not part of the details form. */
export function PrayerTeamCard({ groupId, teams, currentId, teamsHref }: PrayerTeamCardProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [chosenId, setChosenId] = useState<string | null>(teams[0]?.id ?? null);
  const [confirming, setConfirming] = useState<"on" | "off" | null>(null);
  const [saving, setSaving] = useState(false);
  const current = teams.find((t) => t.id === currentId) ?? null;
  const chosen = teams.find((t) => t.id === chosenId) ?? null;
  const items = teams.map((t) => ({ value: t.id, label: t.name }));

  async function save(prayerTeamId: string | null): Promise<boolean> {
    setSaving(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // A write the RLS policy rejects matches zero rows without an error.
    const { data, error } = await supabase
      .from("group_settings")
      .upsert({
        group_id: groupId,
        prayer_team_id: prayerTeamId,
        updated_by: user?.id,
        updated_at: new Date().toISOString(),
      })
      .select("group_id");
    setSaving(false);
    if (error || !data?.length) {
      toast.error("Couldn't save the prayer team. Try again.");
      return false;
    }
    toast.success(prayerTeamId ? "Prayer team turned on." : "Prayer team turned off.");
    router.refresh();
    return true;
  }

  async function turnOn() {
    if (!chosen) return;
    if (chosen.memberNames.length + chosen.hiddenCount > 0) setConfirming("on");
    else await save(chosen.id);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl font-bold text-foreground">Prayer team</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-base text-muted-foreground">Let members share a request with only the prayer team.</p>
        {current ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-base text-foreground">
              <strong className="font-semibold">{current.name}</strong> is the prayer team.
            </p>
            <Button variant="outline" disabled={saving} onClick={() => setConfirming("off")}>
              Turn off prayer team
            </Button>
          </div>
        ) : teams.length === 0 ? (
          <p className="text-base text-foreground">
            Add a team in{" "}
            <Link href={teamsHref} className="font-semibold text-brand-primary-text underline underline-offset-4">
              Teams
            </Link>{" "}
            first.
          </p>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-2">
              <Label htmlFor="prayer_team" className="text-base">
                Team
              </Label>
              <Select items={items} value={chosenId} onValueChange={(v) => setChosenId(v as string | null)}>
                <SelectTrigger id="prayer_team" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button disabled={saving || !chosen} onClick={turnOn}>
              Turn on prayer team
            </Button>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={confirming === "on"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Turn on ${chosen?.name ?? "the prayer team"}?`}
        description="These people will see requests shared with the prayer team."
        confirmLabel="Turn on prayer team"
        pendingLabel="Turning on…"
        confirmVariant="default"
        onConfirm={async () => {
          if (chosen && (await save(chosen.id))) setConfirming(null);
        }}
      >
        <ul className="list-disc space-y-1 pl-6 text-base text-foreground">
          {chosen?.memberNames.map((name, i) => <li key={`${name}-${i}`}>{name}</li>)}
          {chosen && chosen.hiddenCount > 0 ? (
            <li>
              {chosen.hiddenCount === 1
                ? "1 more person whose name you can't see"
                : `${chosen.hiddenCount} more people whose names you can't see`}
            </li>
          ) : null}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirming === "off"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title="Turn off the prayer team?"
        description="Requests shared with the prayer team will be readable only by the people who posted them."
        confirmLabel="Turn off prayer team"
        pendingLabel="Turning off…"
        onConfirm={async () => {
          if (await save(null)) setConfirming(null);
        }}
      />
    </Card>
  );
}
