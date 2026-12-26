import type { ImageSourcePropType } from "react-native";

import type { ToolbarIconName } from "./Icon";

/**
 * The image of each toolbar icon that ships in the app, shown when its symbol can't be drawn.
 * Each file is written by `scripts/toolbar-icons.js` and named for the icon's Material Symbol.
 */
export const TOOLBAR_IMAGES: Record<ToolbarIconName, ImageSourcePropType> = {
  add: require("../../assets/toolbar/add.xml"),
  calendarSkipped: require("../../assets/toolbar/event_busy.xml"),
  checkCircle: require("../../assets/toolbar/check_circle.xml"),
  delete: require("../../assets/toolbar/delete.xml"),
  document: require("../../assets/toolbar/description.xml"),
  edit: require("../../assets/toolbar/edit.xml"),
  email: require("../../assets/toolbar/mail.xml"),
  finish: require("../../assets/toolbar/sports_score.xml"),
  flag: require("../../assets/toolbar/flag.xml"),
  handRaised: require("../../assets/toolbar/front_hand.xml"),
  info: require("../../assets/toolbar/info.xml"),
  more: require("../../assets/toolbar/more_horiz.xml"),
  series: require("../../assets/toolbar/stacks.xml"),
  share: require("../../assets/toolbar/share.xml"),
  video: require("../../assets/toolbar/smart_display.xml"),
};
