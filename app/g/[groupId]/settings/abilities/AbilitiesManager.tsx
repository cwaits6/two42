"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/states/EmptyState";
import { ABILITY_COPY, GROUP_ABILITIES, type GroupAbility } from "@/lib/groups/abilities";
import { abilitySummary, addRole, ROLE_SHORTCUTS } from "@/lib/groups/roleShortcuts";
import { createClient } from "@/lib/supabase/client";

export type AbilityPerson = { id: string; name: string; abilities: GroupAbility[] };

interface AbilitiesManagerProps {
  groupId: string;
  /** The group's members who aren't leaders, with their ticks. */
  people: AbilityPerson[];
}

export function AbilitiesManager({ groupId, people }: AbilitiesManagerProps) {
  const router = useRouter();
  const [editing, setEditing] = useState<AbilityPerson | null>(null);
  const [choosing, setChoosing] = useState(false);

  const holders = people.filter((p) => p.abilities.length > 0);
  const candidates = people.filter((p) => p.abilities.length === 0);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <p className="text-base text-muted-foreground">Leaders have every ability.</p>
        {candidates.length > 0 && (
          <Button size="lg" onClick={() => setChoosing(true)}>
            <Plus className="mr-2 h-5 w-5" />
            Give abilities
          </Button>
        )}
      </div>

      <h2 className="mb-4 text-2xl font-bold text-brand-primary-text">People with abilities</h2>
      {holders.length === 0 ? (
        <EmptyState icon={KeyRound} message="No one has abilities yet." />
      ) : (
        <ul className="space-y-3">
          {holders.map((person) => (
            <li key={person.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center gap-4 pt-5 pb-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{person.name}</p>
                    <p className="text-base text-muted-foreground">{abilitySummary(person.abilities)}</p>
                  </div>
                  <Button variant="outline" onClick={() => setEditing(person)} aria-label={`Edit abilities for ${person.name}`}>
                    <Pencil aria-hidden="true" />
                    Edit
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {choosing && (
        <ChoosePersonDialog
          candidates={candidates}
          onCancel={() => setChoosing(false)}
          onChoose={(person) => {
            setChoosing(false);
            setEditing(person);
          }}
        />
      )}
      {editing && (
        <AbilitiesDialog
          key={editing.id}
          groupId={groupId}
          person={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

function ChoosePersonDialog({
  candidates,
  onCancel,
  onChoose,
}: {
  candidates: AbilityPerson[];
  onCancel: () => void;
  onChoose: (person: AbilityPerson) => void;
}) {
  const [personId, setPersonId] = useState<string | null>(null);
  const items = candidates.map((p) => ({ value: p.id, label: p.name }));
  const chosen = candidates.find((p) => p.id === personId) ?? null;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Give abilities</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label htmlFor="ability-person" className="text-base">
            Member
          </Label>
          <Select items={items} value={personId} onValueChange={(v) => setPersonId(v as string | null)}>
            <SelectTrigger id="ability-person" className="w-full">
              <SelectValue placeholder="Choose a member" />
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
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!chosen} onClick={() => chosen && onChoose(chosen)}>
            Next
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AbilitiesDialog({
  groupId,
  person,
  onClose,
  onSaved,
}: {
  groupId: string;
  person: AbilityPerson;
  onClose: () => void;
  onSaved: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [ticks, setTicks] = useState<Set<GroupAbility>>(() => new Set(person.abilities));
  const [saving, setSaving] = useState(false);

  function toggle(ability: GroupAbility, on: boolean) {
    setTicks((prev) => {
      const next = new Set(prev);
      if (on) next.add(ability);
      else next.delete(ability);
      return next;
    });
  }

  async function save() {
    const before = new Set(person.abilities);
    const added = GROUP_ABILITIES.filter((a) => ticks.has(a) && !before.has(a));
    const removed = GROUP_ABILITIES.filter((a) => !ticks.has(a) && before.has(a));
    setSaving(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    let failed = !user;
    if (user && added.length > 0) {
      const { error } = await supabase.from("group_member_abilities").insert(
        added.map((ability) => ({ group_id: groupId, profile_id: person.id, ability, granted_by: user.id }))
      );
      failed = failed || !!error;
    }
    if (user && removed.length > 0) {
      const { data, error } = await supabase
        .from("group_member_abilities")
        .delete()
        .eq("group_id", groupId)
        .eq("profile_id", person.id)
        .in("ability", removed)
        .select("ability");
      failed = failed || !!error || (data?.length ?? 0) !== removed.length;
    }
    setSaving(false);
    if (failed) {
      toast.error("Couldn't save the abilities. Reload the page and try again.");
      return;
    }
    toast.success("Abilities saved.");
    onSaved();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Abilities</DialogTitle>
          <DialogDescription className="text-base">{person.name}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-2">
          <fieldset>
            <legend className="mb-2 text-base font-medium">Start from a role</legend>
            <div className="flex flex-wrap gap-2">
              {ROLE_SHORTCUTS.map((role) => (
                <Button key={role.name} variant="outline" onClick={() => setTicks((prev) => addRole(prev, role.name))}>
                  {role.name}
                </Button>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-1">
            <legend className="mb-2 text-base font-medium">Abilities</legend>
            {GROUP_ABILITIES.map((ability) => {
              const id = `ability-${ability}`;
              return (
                <div key={ability} className="flex items-start gap-3 py-2">
                  <Checkbox
                    id={id}
                    checked={ticks.has(ability)}
                    onCheckedChange={(on) => toggle(ability, on === true)}
                    aria-describedby={`${id}-description`}
                    className="mt-0.5"
                  />
                  <div>
                    <Label htmlFor={id} className="text-base font-medium">
                      {ABILITY_COPY[ability].label}
                    </Label>
                    <p id={`${id}-description`} className="text-base text-muted-foreground">
                      {ABILITY_COPY[ability].description}
                    </p>
                  </div>
                </div>
              );
            })}
          </fieldset>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save abilities"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
