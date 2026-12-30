import { useNavigation, type Href } from "expo-router";
import { createContext, useContext, type ReactNode } from "react";

import { useGroup } from "@/member/GroupContext";

type LessonsPlace = "group" | "home";

// Set by the route, not read from the path: tabs stay mounted, and the path follows the page in front.
const PlaceContext = createContext<LessonsPlace>("group");

/** Marks lesson pages as the ones in Home's own stack, so what they open stays there and Back ends at Home. */
export function LessonsInHome({ children }: { children: ReactNode }) {
  return <PlaceContext.Provider value="home">{children}</PlaceContext.Provider>;
}

/** The path of Lessons in the tab this page is in. */
export function useLessonsBase(): string {
  const place = useContext(PlaceContext);
  const { group } = useGroup();
  return place === "home" ? `/g/${group.groupId}/lessons` : `/g/${group.groupId}/group/lessons`;
}

/** Where a form goes when it deleted what the page beneath it shows. */
export function useAfterLessonsDelete(): () => Href {
  const place = useContext(PlaceContext);
  const { group } = useGroup();
  const base = useLessonsBase();
  const navigation = useNavigation();
  return () => {
    if (place === "group") return base as Href;
    // Dismissing to a list that isn't in the stack only replaces the form, and Back would then show what was deleted.
    const listBeneath = navigation.getState()?.routes.some((route) => route.name === "lessons/index");
    return (listBeneath ? base : `/g/${group.groupId}`) as Href;
  };
}
