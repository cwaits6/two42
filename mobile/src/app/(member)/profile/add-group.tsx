import { Redirect, useLocalSearchParams } from "expo-router";

import { useMember } from "@/member/MemberContext";
import { GroupForm } from "@/screens/groups/GroupForm";
import { formKind } from "@/screens/groups/formRules";

export default function ProfileAddGroup() {
  const { viewer } = useMember();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  if (viewer?.role === "pending") return <Redirect href="/" />;
  return <GroupForm kind={formKind(mode)} />;
}
