import {
  SymbolView,
  unstable_getMaterialSymbolSourceAsync,
  type AndroidSymbol,
  type SFSymbol,
  type SymbolViewProps,
} from "expo-symbols";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Platform, StyleSheet, useWindowDimensions, View, type ImageSourcePropType } from "react-native";

import { NO_TOOLBAR_DRAW } from "@/config";
import { logWarn } from "@/log";

import { drawnImageLost, TOOLBAR_IMAGES } from "./toolbarImages";

type Symbols = { ios: SFSymbol; android: AndroidSymbol };

/**
 * Every icon the app draws: the SF Symbol an iPhone shows and the Material Symbol an Android phone
 * shows. Material Symbols come in one outlined style, so a filled name shares its outline's symbol.
 */
export const ICONS = {
  add: { ios: "plus", android: "add" },
  bell: { ios: "bell", android: "notifications" },
  bellBadge: { ios: "bell.badge", android: "notifications_unread" },
  birthday: { ios: "birthday.cake", android: "cake" },
  bold: { ios: "bold", android: "format_bold" },
  book: { ios: "book", android: "menu_book" },
  calendar: { ios: "calendar", android: "calendar_today" },
  calendarAdd: { ios: "calendar.badge.plus", android: "calendar_add_on" },
  calendarSkipped: { ios: "calendar.badge.minus", android: "event_busy" },
  camera: { ios: "camera", android: "photo_camera" },
  car: { ios: "car", android: "directions_car" },
  chart: { ios: "chart.bar", android: "bar_chart" },
  check: { ios: "checkmark", android: "check" },
  checkbox: { ios: "square", android: "check_box_outline_blank" },
  checkboxChecked: { ios: "checkmark.square.fill", android: "check_box" },
  checkCircle: { ios: "checkmark.circle", android: "check_circle" },
  checkCircleFilled: { ios: "checkmark.circle.fill", android: "check_circle" },
  chevronDown: { ios: "chevron.down", android: "keyboard_arrow_down" },
  chevronLeft: { ios: "chevron.left", android: "chevron_left" },
  chevronRight: { ios: "chevron.right", android: "chevron_right" },
  chevronUp: { ios: "chevron.up", android: "keyboard_arrow_up" },
  child: { ios: "figure.and.child.holdinghands", android: "child_care" },
  church: { ios: "building.columns", android: "church" },
  circle: { ios: "circle", android: "radio_button_unchecked" },
  close: { ios: "xmark", android: "close" },
  coffee: { ios: "cup.and.saucer", android: "coffee" },
  copy: { ios: "doc.on.doc", android: "content_copy" },
  cross: { ios: "cross", android: "health_cross" },
  delete: { ios: "trash", android: "delete" },
  dining: { ios: "fork.knife", android: "restaurant" },
  document: { ios: "doc.text", android: "description" },
  download: { ios: "square.and.arrow.down", android: "download" },
  edit: { ios: "pencil", android: "edit" },
  email: { ios: "envelope", android: "mail" },
  eye: { ios: "eye", android: "visibility" },
  faceId: { ios: "faceid", android: "face" },
  finish: { ios: "flag.checkered", android: "sports_score" },
  flag: { ios: "flag", android: "flag" },
  gift: { ios: "gift", android: "redeem" },
  globe: { ios: "globe", android: "language" },
  graduation: { ios: "graduationcap", android: "school" },
  grid: { ios: "square.grid.2x2", android: "grid_view" },
  gridFilled: { ios: "square.grid.2x2.fill", android: "grid_view" },
  handRaised: { ios: "hand.raised", android: "front_hand" },
  handshake: { ios: "hands.clap", android: "handshake" },
  heart: { ios: "heart", android: "favorite" },
  help: { ios: "questionmark.circle", android: "help" },
  home: { ios: "house", android: "home" },
  homeFilled: { ios: "house.fill", android: "home" },
  indent: { ios: "increase.indent", android: "format_indent_increase" },
  inbox: { ios: "tray", android: "inbox" },
  info: { ios: "info.circle", android: "info" },
  italic: { ios: "italic", android: "format_italic" },
  key: { ios: "key", android: "key" },
  leaders: { ios: "person.badge.key", android: "manage_accounts" },
  link: { ios: "link", android: "link" },
  location: { ios: "mappin.and.ellipse", android: "location_on" },
  lock: { ios: "lock", android: "lock" },
  megaphone: { ios: "megaphone", android: "campaign" },
  menu: { ios: "line.3.horizontal", android: "menu" },
  message: { ios: "message", android: "chat_bubble" },
  messageFilled: { ios: "message.fill", android: "chat_bubble" },
  minus: { ios: "minus", android: "remove" },
  more: { ios: "ellipsis", android: "more_horiz" },
  moreCircle: { ios: "ellipsis.circle", android: "pending" },
  music: { ios: "music.note", android: "music_note" },
  next: { ios: "arrow.forward.circle", android: "arrow_circle_right" },
  outdent: { ios: "decrease.indent", android: "format_indent_decrease" },
  passkey: { ios: "person.badge.key", android: "passkey" },
  people: { ios: "person.2", android: "group" },
  peopleFilled: { ios: "person.2.fill", android: "group" },
  peopleThree: { ios: "person.3", android: "groups" },
  person: { ios: "person.crop.circle", android: "account_circle" },
  personAdd: { ios: "person.badge.plus", android: "person_add" },
  personCircleAdd: { ios: "person.crop.circle.badge.plus", android: "group_add" },
  phone: { ios: "phone", android: "call" },
  photo: { ios: "photo", android: "image" },
  play: { ios: "play.fill", android: "play_arrow" },
  playCircle: { ios: "play.circle", android: "play_circle" },
  prayer: { ios: "hands.sparkles", android: "folded_hands" },
  removeLink: { ios: "personalhotspot.slash", android: "link_off" },
  reply: { ios: "arrowshape.turn.up.left", android: "reply" },
  search: { ios: "magnifyingglass", android: "search" },
  series: { ios: "square.stack", android: "stacks" },
  settings: { ios: "gearshape", android: "settings" },
  share: { ios: "square.and.arrow.up", android: "share" },
  shield: { ios: "shield", android: "shield" },
  signOut: { ios: "rectangle.portrait.and.arrow.right", android: "logout" },
  sprout: { ios: "leaf", android: "eco" },
  star: { ios: "star", android: "star" },
  sun: { ios: "sun.max", android: "sunny" },
  tag: { ios: "tag", android: "label" },
  touchId: { ios: "touchid", android: "fingerprint" },
  video: { ios: "play.rectangle", android: "smart_display" },
} as const satisfies Record<string, Symbols>;

export type IconName = keyof typeof ICONS;

// SF Symbols has praying hands only with sparkles, and the sparkles are the symbol's second layer.
const FIRST_LAYER_ONLY: ReadonlySet<IconName> = new Set(["prayer"]);

type IconProps = { name: IconName } & Pick<SymbolViewProps, "size" | "tintColor" | "style">;

const DEFAULT_SIZE = 24;
// Since Android 14 larger text grows by less than the font scale. Up to this size it still grows by exactly the scale.
const PROPORTIONAL_TEXT = 8;

/**
 * Android's symbol is a letter of a font, which grows with the phone's text size while its box does
 * not, and `SymbolView` can't turn that off. So the letter is drawn at a size whose growth is known,
 * then stretched to fill the box.
 */
function AndroidIcon({ name, size: given, tintColor, style }: IconProps) {
  const { fontScale } = useWindowDimensions();
  const size = given ?? DEFAULT_SIZE;
  const drawn = fontScale > 1 ? Math.min(size, PROPORTIONAL_TEXT * fontScale) : size;
  return (
    <View style={[styles.box, { width: size, height: size }, style]}>
      <SymbolView
        name={ICONS[name]}
        size={drawn / fontScale}
        tintColor={tintColor}
        style={{ width: drawn, height: drawn, transform: [{ scale: size / drawn }] }}
      />
    </View>
  );
}

const styles = StyleSheet.create({ box: { alignItems: "center", justifyContent: "center" } });

/** One of the app's icons, drawn with the phone's own symbol set, at the size it is given whatever the text size. */
export function Icon({ name, ...rest }: IconProps) {
  if (Platform.OS === "android") return <AndroidIcon name={name} {...rest} />;
  if (Platform.OS === "ios" && FIRST_LAYER_ONLY.has(name)) {
    // A tint redraws every layer in one color, so the palette carries it instead.
    const { tintColor, ...props } = rest;
    return <SymbolView name={ICONS[name]} {...props} type="palette" colors={[tintColor ?? "black", "transparent"]} />;
  }
  return <SymbolView name={ICONS[name]} {...rest} />;
}

const TOOLBAR_ICON_SIZE = 24;
const TOOLBAR_DRAW_ATTEMPTS = 3;
// Loads that leave icons out are tried again after these waits, and after that each time the app comes back to the front.
const TOOLBAR_RETRY_DELAYS_MS = [10_000, 60_000, 300_000];

/**
 * Every icon a `Stack.Toolbar` button, menu or menu action shows. Android's toolbar leaves out a
 * button that has no image, so each name here has an image that ships in the app
 * (`toolbarImages.android.ts`) for when its symbol can't be drawn.
 */
export const TOOLBAR_ICON_NAMES = [
  "add",
  "calendarSkipped",
  "checkCircle",
  "copy",
  "delete",
  "document",
  "edit",
  "email",
  "finish",
  "flag",
  "handRaised",
  "info",
  "more",
  "series",
  "share",
  "video",
] as const satisfies readonly IconName[];

export type ToolbarIconName = (typeof TOOLBAR_ICON_NAMES)[number];

export type ToolbarImages = Partial<Record<ToolbarIconName, ImageSourcePropType>>;

export type ToolbarIcon = (name: ToolbarIconName) => SFSymbol | ImageSourcePropType | undefined;

/**
 * The toolbar icons of one platform. The router's toolbar takes a symbol name on iPhone but only an
 * image on Android, and a screen asks for its icon while it renders, so Android's images are drawn
 * before the first screen is. Until an icon is drawn, and when it can't be, Android answers the
 * image of it that ships in the app. `drawOff` fails every draw, as a phone that can't load the font does.
 * `lost` tells whether a drawn image's file is gone: Android keeps it in the app's cache folder,
 * which it may empty while the app runs.
 */
export function toolbarIcons(
  os: typeof Platform.OS,
  shipped: ToolbarImages = TOOLBAR_IMAGES,
  drawOff: boolean = NO_TOOLBAR_DRAW,
  lost: (image: ImageSourcePropType) => boolean = drawnImageLost,
) {
  const images = new Map<ToolbarIconName, ImageSourcePropType>();
  const listeners = new Set<() => void>();
  let loading: Promise<boolean> | undefined;
  // A new lookup each time an image is drawn, so a screen that rendered before it renders again.
  let lookup: ToolbarIcon = os === "android" ? (name) => shipped[name] : (name) => ICONS[name].ios;
  const missing = () => TOOLBAR_ICON_NAMES.filter((name) => !images.has(name));
  const show = () => {
    const drawn = new Map(images);
    lookup = (name) => drawn.get(name) ?? shipped[name];
    for (const listener of listeners) listener();
  };
  const draw = async (names: ToolbarIconName[]): Promise<unknown> => {
    if (drawOff) return new Error("Toolbar icon drawing is off");
    let failure: unknown;
    await Promise.all(
      names.map(async (name) => {
        try {
          // The toolbar tints its images, so the color drawn here is never seen.
          const image = await unstable_getMaterialSymbolSourceAsync(ICONS[name].android, TOOLBAR_ICON_SIZE, "black");
          if (image) images.set(name, image);
        } catch (error) {
          failure = error;
        }
      }),
    );
    return failure;
  };
  return {
    needsLoad: os === "android",
    /** Resolves true once every icon is drawn. A load that left some out is not kept, so the next one draws them. */
    load(): Promise<boolean> {
      if (os !== "android") return Promise.resolve(true);
      loading ??= (async () => {
        const before = images.size;
        // A drawn icon is the one the rest of the app's icons match, so a failed draw is tried again.
        let failure: unknown;
        for (let attempt = 0; attempt < TOOLBAR_DRAW_ATTEMPTS && missing().length > 0; attempt++) failure = await draw(missing());
        if (images.size > before) show();
        const left = missing().length;
        if (left > 0) {
          logWarn("Toolbar icons could not be drawn", failure, { step: "draw_toolbar_icons", ids: { missing: left } });
          loading = undefined;
        }
        return left === 0;
      })();
      return loading;
    },
    /** Stops answering each drawn image whose file is gone, so its shipped image shows until the next load draws it. True when any was. */
    dropLost(): boolean {
      const gone = [...images].filter(([, image]) => lost(image)).map(([name]) => name);
      if (gone.length === 0) return false;
      for (const name of gone) images.delete(name);
      loading = undefined;
      show();
      return true;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    lookup(): ToolbarIcon {
      return lookup;
    },
    icon(name: ToolbarIconName): SFSymbol | ImageSourcePropType | undefined {
      return lookup(name);
    },
  };
}

const toolbar = toolbarIcons(Platform.OS);

/** True once `useToolbarIcon` can answer: at once on iPhone, after the first load on Android. */
export function useToolbarIconsLoaded(): boolean {
  const [loaded, setLoaded] = useState(!toolbar.needsLoad);
  useEffect(() => {
    if (!toolbar.needsLoad) return;
    let complete = false;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void toolbar.load().then((all) => {
        complete = all;
        setLoaded(true);
        if (!all && timer === undefined && retries < TOOLBAR_RETRY_DELAYS_MS.length) {
          timer = setTimeout(() => {
            timer = undefined;
            load();
          }, TOOLBAR_RETRY_DELAYS_MS[retries++]);
        }
      });
    load();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      // The cache may have been emptied while the app was away.
      if (toolbar.dropLost()) complete = false;
      if (!complete) load();
    });
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, []);
  return loaded;
}

/**
 * The `icon` of a `Stack.Toolbar` button, menu or menu action, read through a hook so a screen
 * renders again when an Android image is drawn after it first rendered.
 */
export function useToolbarIcon(): ToolbarIcon {
  return useSyncExternalStore(toolbar.subscribe, toolbar.lookup);
}

/** The props of a `NativeTabs.Trigger.Icon`; `selected` is the icon the chosen tab shows instead. */
export function tabIcon(name: IconName, selected?: IconName) {
  if (!selected) return { sf: ICONS[name].ios, md: ICONS[name].android };
  return {
    sf: { default: ICONS[name].ios, selected: ICONS[selected].ios },
    md: { default: ICONS[name].android, selected: ICONS[selected].android },
  };
}
