import type { ImageSourcePropType } from "react-native";

import type { ToolbarImages } from "./Icon";

/** The toolbar icon images that ship in the app. The iPhone's toolbar takes symbol names, so it ships none; Android's file holds them. */
export const TOOLBAR_IMAGES: ToolbarImages = {};

/** The iPhone draws no toolbar image, so none can be lost. */
export function drawnImageLost(_image: ImageSourcePropType): boolean {
  return false;
}
