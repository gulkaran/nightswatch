import { SymbolView } from "expo-symbols";
import { type ReactNode, useRef, useState } from "react";
import { Animated, LayoutAnimation, Pressable, StyleSheet, View } from "react-native";
import { useReduceMotion } from "../lib/use-reduce-motion";
import { useTheme } from "../theme/ThemeProvider";
import { StatusBadge } from "./StatusBadge";
import { SectionTitle } from "./primitives";

export function CollapsibleSection({
  title,
  count,
  children,
  testID,
}: {
  title: string;
  count: number;
  children: ReactNode;
  testID?: string;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState(true);
  const turn = useRef(new Animated.Value(1)).current;

  const toggle = () => {
    const next = !open;
    if (reduceMotion) {
      turn.setValue(next ? 1 : 0);
    } else {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      Animated.timing(turn, {
        toValue: next ? 1 : 0,
        duration: 220,
        useNativeDriver: true,
      }).start();
    }
    setOpen(next);
  };

  return (
    <View style={styles.section}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${count}`}
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        onPress={toggle}
        style={styles.heading}
      >
        <SectionTitle>{title}</SectionTitle>
        <StatusBadge label={String(count)} tone="warning" />
        <Animated.View
          style={[
            styles.chevron,
            {
              transform: [
                {
                  rotate: turn.interpolate({
                    inputRange: [0, 1],
                    outputRange: ["0deg", "90deg"],
                  }),
                },
              ],
            },
          ]}
        >
          <SymbolView
            name="chevron.right"
            size={12}
            weight="semibold"
            tintColor={colors.secondaryLabel}
          />
        </Animated.View>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 24,
  },
  chevron: {
    marginLeft: "auto",
  },
});
