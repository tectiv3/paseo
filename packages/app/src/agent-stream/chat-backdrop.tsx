import { useMemo } from "react";
import { Image, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { ChatBackground } from "./use-chat-background";

/**
 * The host background, painted behind the timeline. Absolutely positioned and non-interactive, so
 * it never participates in the list's layout or in hit testing.
 */
export function ChatBackdrop({ background }: { background: ChatBackground }) {
  const source = useMemo(() => ({ uri: background.source }), [background.source]);
  return (
    <View style={stylesheet.container} pointerEvents="none">
      <Image source={source} style={stylesheet.image} resizeMode="cover" />
      <View style={stylesheet.scrim} />
    </View>
  );
}

const stylesheet = StyleSheet.create((theme) => ({
  container: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  image: {
    width: "100%",
    height: "100%",
  },
  scrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: theme.colors.chatBackgroundScrim,
  },
}));
