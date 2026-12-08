import { useLocalSearchParams } from "expo-router";

import { EditMember } from "@/screens/churchAdmin/EditMember";

export default function EditMemberRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EditMember memberId={id} />;
}
