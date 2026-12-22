import { type ReactNode, useEffect, useRef } from "react";
import { Animated, StyleSheet } from "react-native";
import { useReduceMotion } from "../lib/use-reduce-motion";
import { GlassSurface } from "./GlassSurface";

/** Clears the floating native tab bar. */
export const ABOVE_TAB_BAR = 96;

export function GlassActionBar({
  children,
  bottom,
  testID,
}: {
  children: ReactNode;
  bottom: number;
  testID?: string;
}) {
  const reduceMotion = useReduceMotion();
  const offset = useRef(new Animated.Value(24)).current;

  // Slides only: Liquid Glass stops rendering when an ancestor's opacity reaches 0.
  useEffect(() => {
    if (reduceMotion) {
      offset.setValue(0);
      return;
    }
    const entrance = Animated.spring(offset, {
      toValue: 0,
      useNativeDriver: true,
      damping: 18,
      stiffness: 220,
    });
    entrance.start();
    return () => entrance.stop();
  }, [offset, reduceMotion]);

  return (
    <Animated.View
      testID={testID}
      pointerEvents="box-none"
      style={[styles.position, { bottom, transform: [{ translateY: offset }] }]}
    >
      <GlassSurface glassEffectStyle="regular" isInteractive style={styles.bar}>
        {children}
      </GlassSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  position: {
    position: "absolute",
    left: 16,
    right: 16,
  },
  bar: {
    minHeight: 56,
    borderRadius: 28,
    paddingVertical: 8,
    paddingLeft: 18,
    paddingRight: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
});
