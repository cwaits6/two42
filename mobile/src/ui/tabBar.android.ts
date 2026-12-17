import { useScheme } from "@/theme/useScheme";

import { materialRoles } from "./material";

/**
 * The Material bottom bar in the brand's roles, in the mode the app is in:
 * the selected tab sits on the Clay tint pill, and every tab keeps its label.
 */
export function useTabBarProps() {
  const roles = materialRoles(useScheme().values);
  return {
    backgroundColor: roles.surfaceContainer,
    indicatorColor: roles.secondaryContainer,
    rippleColor: roles.secondaryContainer,
    tintColor: roles.onSecondaryContainer,
    iconColor: { default: roles.onSurfaceVariant, selected: roles.onSecondaryContainer },
    labelStyle: { default: { color: roles.onSurfaceVariant }, selected: { color: roles.onSurface } },
    labelVisibilityMode: "labeled" as const,
  };
}
