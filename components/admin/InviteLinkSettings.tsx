"use client";

import { useMemo } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createClient } from "@/lib/supabase/client";
import { useSettingSave } from "@/components/admin/useSettingSave";
import {
  INVITE_LINK_POLICIES,
  INVITE_LINK_POLICY_LABELS,
  parseInviteLinkPolicy,
  type InviteLinkPolicy,
} from "@/lib/groups/invites";

const POLICY_COPY: Record<InviteLinkPolicy, { description: string; saved: string }> = {
  join: {
    description: "Someone new who opens an invite link gets an email to set up their account and joins the group.",
    saved: "People who open an invite link now join right away.",
  },
  ask_admin: {
    description: "Someone new who opens an invite link waits in Requests until a church admin approves them.",
    saved: "People who open an invite link now wait for a church admin.",
  },
};

const POLICY_OPTIONS = INVITE_LINK_POLICIES.map((value) => ({
  value,
  label: INVITE_LINK_POLICY_LABELS[value],
}));

interface InviteLinkSettingsProps {
  /** The caller's own org, as RLS returned it; never an id the browser typed. */
  orgId: string;
  policy: InviteLinkPolicy;
}

/** Church admin control for what a group invite link does for someone without an account. */
export function InviteLinkSettings({ orgId, policy }: InviteLinkSettingsProps) {
  const supabase = useMemo(() => createClient(), []);
  const { value: selected, saving, save } = useSettingSave(policy, {
    write: async (next) => {
      const { data, error } = await supabase
        .from("organizations")
        .update({ invite_link_policy: next })
        .eq("id", orgId)
        .select("invite_link_policy");
      return !error && (data?.length ?? 0) > 0;
    },
    saved: (next) => POLICY_COPY[next].saved,
    action: "save the invite link setting",
  });

  return (
    <div className="rounded-2xl border border-border bg-card px-5 py-4">
      <div className="space-y-2">
        <Label htmlFor="invite-link-policy" className="text-base">
          Invite links
        </Label>
        <Select
          items={POLICY_OPTIONS}
          value={selected}
          onValueChange={(raw) => save(parseInviteLinkPolicy(raw))}
          disabled={saving}
        >
          <SelectTrigger id="invite-link-policy" className="h-12 w-full text-base sm:max-w-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POLICY_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value} className="text-base">
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-base text-muted-foreground">{POLICY_COPY[selected].description}</p>
      </div>
    </div>
  );
}
