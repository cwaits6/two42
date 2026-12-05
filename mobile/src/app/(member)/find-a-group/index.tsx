import { FindAGroup } from "@/screens/groups/FindAGroup";

export default function FindAGroupSheet() {
  return <FindAGroup closable addHref={(kind) => ({ pathname: "/find-a-group/add", params: { mode: kind } })} />;
}
