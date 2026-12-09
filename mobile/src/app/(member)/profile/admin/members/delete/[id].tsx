import { useLocalSearchParams } from "expo-router";

import { DeleteAccountReview } from "@/screens/churchAdmin/DeleteAccountReview";

export default function DeleteMember() {
  const { id, noAccount } = useLocalSearchParams<{ id: string; noAccount?: string }>();
  return <DeleteAccountReview memberId={id} noAccount={noAccount === "1"} />;
}
