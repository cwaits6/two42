"use client";

import { createContext, useContext, useState } from "react";
import type { Account } from "./account";

interface SidebarContextValue {
  /** Null when signed out. */
  account: Account | null;
  /** The viewer's groups whose menu shows Serving. */
  servingGroupIds: readonly string[];
  /** The viewer's groups with the Supper club on. */
  supperClubGroupIds: readonly string[];
  orgName: string;
  /** Requests waiting on a church admin; null for anyone else, or when they could not be counted. */
  waitingRequests: number | null;
  /** Requests to join waiting on each group the viewer leads; a group is absent when it could not be counted. */
  groupWaitingRequests: Record<string, number>;
  /** The church's Messages switch, for a signed-in person who is not pending. */
  messagesOn: boolean;
  /** The viewer's conversations with something new; null when Messages is off or they could not be counted. */
  unreadMessages: number | null;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

const NO_GROUP_COUNTS: Record<string, number> = {};
const NO_GROUPS: readonly string[] = [];

export function SidebarProvider({
  account,
  servingGroupIds = NO_GROUPS,
  orgName,
  waitingRequests = null,
  groupWaitingRequests = NO_GROUP_COUNTS,
  supperClubGroupIds = NO_GROUPS,
  messagesOn = false,
  unreadMessages = null,
  children,
}: Pick<SidebarContextValue, "account" | "orgName"> &
  Partial<Pick<SidebarContextValue, "waitingRequests" | "groupWaitingRequests" | "servingGroupIds" | "supperClubGroupIds" | "messagesOn" | "unreadMessages">> & {
    children: React.ReactNode;
  }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <SidebarContext.Provider
      value={{
        account,
        servingGroupIds,
        supperClubGroupIds,
        orgName,
        waitingRequests,
        groupWaitingRequests,
        messagesOn,
        unreadMessages,
        collapsed,
        setCollapsed,
      }}
    >
      {children}
    </SidebarContext.Provider>
  );
}

/** The waiting count for the menu, or null outside the frame. */
export function useWaitingRequests(): number | null {
  return useContext(SidebarContext)?.waitingRequests ?? null;
}

/** A group's waiting requests to join for its leader; null at zero, when not counted, or outside the frame. */
export function useGroupWaitingRequests(groupId: string | null | undefined): number | null {
  const counts = useContext(SidebarContext)?.groupWaitingRequests;
  const count = groupId ? counts?.[groupId] : undefined;
  return count ? count : null;
}

/** Whether to offer Messages; false outside the frame. */
export function useMessagesOn(): boolean {
  return useContext(SidebarContext)?.messagesOn ?? false;
}

export function useSidebar() {
  const ctx = useContext(SidebarContext);
  if (!ctx) throw new Error("useSidebar must be used within SidebarProvider");
  return ctx;
}
