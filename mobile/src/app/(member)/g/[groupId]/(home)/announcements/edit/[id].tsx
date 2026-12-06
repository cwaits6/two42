import { useLocalSearchParams } from "expo-router";

import { EditAnnouncementScreen } from "@/screens/announcements/EditAnnouncementScreen";

export default function EditAnnouncement() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EditAnnouncementScreen id={id} />;
}
