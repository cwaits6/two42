// Copied from components/admin/InviteLinkSettings.tsx in the web app; keep the two in step.
import { INVITE_LINK_POLICIES, INVITE_LINK_POLICY_LABELS, type InviteLinkPolicy } from "./invites";

export const POLICY_COPY: Record<InviteLinkPolicy, { description: string; saved: string }> = {
  join: {
    description: "Someone new who opens an invite link gets an email to set up their account and joins the group.",
    saved: "People who open an invite link now join right away.",
  },
  ask_admin: {
    description: "Someone new who opens an invite link waits in Requests until a church admin approves them.",
    saved: "People who open an invite link now wait for a church admin.",
  },
};

export const POLICY_OPTIONS = INVITE_LINK_POLICIES.map((value) => ({
  value,
  label: INVITE_LINK_POLICY_LABELS[value],
}));
