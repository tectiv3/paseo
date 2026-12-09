import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WindowInsetsContext } from "./context";

export { useWindowLayout } from "./context";
export { WindowLayoutActions, WindowLayoutActionsHost } from "./actions";
export { WindowLayoutSurface, WindowLayoutDivisionGap } from "./surface";
export { useTopBand } from "./context";
export { WindowSafeArea, useWindowSafeAreaInsets } from "./window-safe-area";
export {
  resolveDesktopDivisionLayout,
  resolveWorkspaceActionPlacement,
  resolveWorkspaceBarActions,
} from "./model";
export type { DesktopDivisionLayout, TopBand, WindowLayout, WindowLayoutRect } from "./model";

export function WindowLayoutProvider({ children }: { children: ReactNode }) {
  // Without this the window insets are null and every `useWindowSafeAreaInsets()` call throws —
  // which took the whole sessions shell down on web, where this file (not `index.ios`) is used.
  const insets = useSafeAreaInsets();
  return <WindowInsetsContext.Provider value={insets}>{children}</WindowInsetsContext.Provider>;
}
