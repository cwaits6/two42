import { useGroup } from "@/member/GroupContext";
import { WhenUnlocked } from "@/screens/messages/lock/LockedMessages";
import { NewMessage } from "@/screens/messages/NewMessage";

export default function NewMessagePage() {
  const { viewer } = useGroup();
  return (
    <WhenUnlocked viewer={viewer} title="New message">
      <NewMessage />
    </WhenUnlocked>
  );
}
