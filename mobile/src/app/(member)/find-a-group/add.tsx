import { useLocalSearchParams } from "expo-router";

import { GroupForm } from "@/screens/groups/GroupForm";
import { formKind } from "@/screens/groups/formRules";

export default function AddGroup() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <GroupForm kind={formKind(mode)} />;
}
