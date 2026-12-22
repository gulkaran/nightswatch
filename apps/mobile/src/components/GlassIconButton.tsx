import * as Haptics from "expo-haptics";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useRef } from "react";
import { Animated, Easing, Pressable, StyleSheet } from "react-native";
import { useReduceMotion } from "../lib/use-reduce-motion";
import { useTheme } from "../theme/ThemeProvider";
import { GlassSurface } from "./GlassSurface";

export function GlassIconButton({
  icon,
  label,
  onPress,
  busy = false,
  disabled = false,
  testID,
}: {
  icon: SymbolViewProps["name"];
  label: string;
  onPress: () => void;
  /** Spins the icon and ignores presses. */
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const rotation = useRef(new Animated.Value(0)).current;
  const inactive = busy || disabled;

  useEffect(() => {
    if (!busy || reduceMotion) {
      return;
    }
    const spin = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    spin.start();
    return () => {
      spin.stop();
      rotation.setValue(0);
    };
  }, [busy, reduceMotion, rotation]);

  return (
    <GlassSurface isInteractive={!inactive} style={styles.surface}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ busy, disabled: inactive }}
        disabled={inactive}
        hitSlop={4}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => {});
          onPress();
        }}
        style={styles.pressable}
      >
        <Animated.View
          style={{
            transform: [
              {
                rotate: rotation.interpolate({
                  inputRange: [0, 1],
                  outputRange: ["0deg", "360deg"],
                }),
              },
            ],
          }}
        >
          <SymbolView
            name={icon}
            size={18}
            weight="medium"
            tintColor={inactive ? colors.mutedForeground : colors.foreground}
          />
        </Animated.View>
      </Pressable>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  surface: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  pressable: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
