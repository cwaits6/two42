import { usePathname, useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BackHandler, Image, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Drawer } from "react-native-drawer-layout";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { offersAllGroups } from "@/groups/activeGroup";
import { useGroupAreas } from "@/screens/groupAreas";
import { activeGroup } from "@/services";
import { groupTextColor } from "@/shared/groupSettings";
import { groupInitials } from "@/shared/groups";
import { useStore } from "@/shared/store";
import { radius, space } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";
import { Icon } from "@/ui/Icon";
import { ANDROID_TARGET, MATERIAL_ITEM, materialRoles } from "@/ui/material";
import { Text } from "@/ui/Text";

import { DrawerContext } from "./drawer";
import { useGroup } from "./GroupContext";
import { currentPage, groupPages, type GroupPage } from "./groupPages";
import { useMember } from "./MemberContext";

const DRAWER_WIDTH = 360;
// Material leaves this much of the page showing beside an open drawer.
const PAGE_SHOWING = 56;

/** Whether the tab on screen shows every group: Home or Calendar, with All groups chosen. */
function showsAllGroups(pathname: string, groupId: string, allChosen: boolean, groups: readonly unknown[]): boolean {
  const base = `/g/${groupId}`;
  return allChosen && offersAllGroups(groups) && (pathname === base || pathname === `${base}/calendar`);
}

function DrawerContent({ close }: { close: () => void }) {
  const { group } = useGroup();
  const { groups } = useMember();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const roles = materialRoles(useScheme().values);
  const areas = useGroupAreas();
  const allChosen = useStore(activeGroup.allGroups);
  const all = showsAllGroups(pathname, group.groupId, allChosen, groups);
  const sections = groupPages(group, areas);
  const selected = currentPage(sections, pathname);

  const open = (page: GroupPage) => {
    close();
    router.navigate(page.href as Href);
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.lg }]}
      testID="group-drawer"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={all ? "Switch group. Showing all groups" : `${group.name}. Switch group`}
        onPress={() => {
          close();
          router.push("/switch-group");
        }}
        android_ripple={{ color: roles.secondaryContainer }}
        style={styles.switcher}
        testID="drawer-switch-group"
      >
        {all ? (
          <View style={[styles.tile, { backgroundColor: roles.secondaryContainer }]}>
            <Icon name="peopleThree" size={20} tintColor={roles.onSecondaryContainer} />
          </View>
        ) : (
          <View style={[styles.tile, { backgroundColor: group.color }]}>
            <Text variant="label" color={groupTextColor(group.color)} maxFontSizeMultiplier={1.2}>
              {groupInitials(group.name)}
            </Text>
          </View>
        )}
        <View style={styles.switcherText}>
          <Text variant="bodyStrong" color={roles.onSurface} numberOfLines={2}>
            {all ? "All groups" : group.name}
          </Text>
          <Text variant="caption" color={roles.onSurfaceVariant}>
            Switch group
          </Text>
        </View>
        <Icon name="chevronDown" size={18} tintColor={roles.onSurfaceVariant} />
      </Pressable>
      <View style={[styles.divider, { backgroundColor: roles.outlineVariant }]} />
      {sections.map((section) => (
        <View key={section.title ?? "pages"} style={styles.section}>
          {section.title ? (
            <Text variant="label" color={roles.onSurfaceVariant} style={styles.sectionTitle} accessibilityRole="header">
              {section.title}
            </Text>
          ) : null}
          {section.pages.map((page) => {
            const on = page.key === selected;
            const tint = on ? roles.onSecondaryContainer : roles.onSurfaceVariant;
            return (
              <Pressable
                key={page.key}
                accessibilityRole="button"
                accessibilityLabel={page.label}
                accessibilityState={{ selected: on }}
                onPress={() => open(page)}
                android_ripple={{ color: roles.secondaryContainer, borderless: false }}
                style={[styles.item, on && { backgroundColor: roles.secondaryContainer }]}
                testID={`drawer-${page.key}`}
              >
                {page.icon === "prayer" ? (
                  <Image
                    // Praying hands with the symbol's sparkle layer left out, as on the Group tab.
                    source={require("../../assets/tabs/prayer.png")}
                    style={[styles.image, { tintColor: tint }]}
                  />
                ) : (
                  <Icon name={page.icon} size={24} tintColor={tint} />
                )}
                <Text variant="label" color={on ? roles.onSecondaryContainer : roles.onSurface} style={styles.itemLabel}>
                  {page.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * The Android navigation drawer: the group switcher and every page of the
 * group, opened from the menu button at the left of a tab's top bar. It opens
 * from that button only, since an edge swipe would fight the system's Back
 * gesture, and while it is open the system Back closes it before anything else.
 */
export function GroupDrawer({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { width } = useWindowDimensions();
  const roles = materialRoles(useScheme().values);
  const control = useMemo(() => ({ open: () => setOpen(true) }), []);

  useEffect(() => {
    if (!open) return;
    // Added after the navigator's own listener, so it runs first and the screen under the drawer stays put.
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [open]);

  return (
    <DrawerContext.Provider value={control}>
      <Drawer
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        drawerType="front"
        swipeEnabled={false}
        overlayStyle={{ backgroundColor: roles.scrim }}
        overlayAccessibilityLabel="Close menu"
        drawerStyle={[
          styles.drawer,
          { width: Math.min(DRAWER_WIDTH, width - PAGE_SHOWING), backgroundColor: roles.surfaceContainer },
        ]}
        renderDrawerContent={() => <DrawerContent close={() => setOpen(false)} />}
      >
        {children}
      </Drawer>
    </DrawerContext.Provider>
  );
}

const styles = StyleSheet.create({
  drawer: { borderTopRightRadius: radius.md, borderBottomRightRadius: radius.md },
  content: { paddingHorizontal: space.md, gap: space.xs },
  switcher: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: MATERIAL_ITEM,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    overflow: "hidden",
  },
  switcherText: { flex: 1 },
  tile: { width: 40, height: 40, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: space.sm, marginHorizontal: space.lg },
  section: { gap: space.xs },
  sectionTitle: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs, minHeight: ANDROID_TARGET, textAlignVertical: "center" },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: MATERIAL_ITEM,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    overflow: "hidden",
  },
  image: { width: 24, height: 24 },
  itemLabel: { flex: 1 },
});
