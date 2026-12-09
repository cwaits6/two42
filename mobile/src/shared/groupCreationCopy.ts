// Copied from components/admin/OrgGroupControls.tsx in the web app; keep the two in step.
import { GROUP_CREATION_POLICIES, type GroupCreationPolicy } from "./groupCreation";

export const POLICY_COPY: Record<GroupCreationPolicy, { label: string; description: string; saved: string }> = {
  open: {
    label: "Open",
    description: "Any member can add a group. It goes live at once.",
    saved: "Members can now add groups.",
  },
  approval: {
    label: "Approval required",
    description: "A member asks for a group. A church admin approves it.",
    saved: "Members now request a group and a church admin approves it.",
  },
  admins: {
    label: "Church admins only",
    description: "Only church admins add groups.",
    saved: "Only church admins can add groups now.",
  },
};

export const POLICY_OPTIONS = GROUP_CREATION_POLICIES.map((value) => ({
  value,
  ...POLICY_COPY[value],
}));
