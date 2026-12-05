import { Redirect } from "expo-router";

import { useMember } from "@/member/MemberContext";
import { FindAGroup } from "@/screens/groups/FindAGroup";

export default function ProfileFindAGroup() {
  const { viewer } = useMember();
  // A link can open this route for an account the church has not approved, which joins nothing.
  if (viewer?.role === "pending") return <Redirect href="/" />;
  return <FindAGroup addHref={(kind) => ({ pathname: "/profile/add-group", params: { mode: kind } })} />;
}
