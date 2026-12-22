import { type GlassStyle, GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { useTheme } from "../theme/ThemeProvider";

let cachedGlassSupport: boolean | null = null;

function supportsLiquidGlass(): boolean {
  if (cachedGlassSupport === null) {
    try {
      cachedGlassSupport = isLiquidGlassAvailable();
    } catch {
      cachedGlassSupport = false;
    }
  }
  return cachedGlassSupport;
}

export interface GlassSurfaceProps extends ViewProps {
  children?: ReactNode;
  glassEffectStyle?: GlassStyle;
  isInteractive?: boolean;
  tintColor?: string;
  style?: StyleProp<ViewStyle>;
}

export function GlassSurface({
  children,
  glassEffectStyle = "regular",
  isInteractive = false,
  tintColor,
  style,
  ...rest
}: GlassSurfaceProps) {
  const { colors, scheme } = useTheme();

  if (supportsLiquidGlass()) {
    return (
      <GlassView
        glassEffectStyle={glassEffectStyle}
        isInteractive={isInteractive}
        tintColor={tintColor}
        colorScheme={scheme}
        style={style}
        {...rest}
      >
        {children}
      </GlassView>
    );
  }

  return (
    <View
      style={[
        styles.fallbackBase,
        {
          backgroundColor: tintColor ?? colors.glassFallbackBackground,
          borderColor: colors.glassFallbackBorder,
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}

export interface GlassPillButtonProps {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function GlassPillButton({
  label,
  selected = false,
  disabled = false,
  onPress,
  testID,
  style,
}: GlassPillButtonProps) {
  const { colors, radii } = useTheme();

  const handlePress = () => {
    void Haptics.selectionAsync().catch(() => {});
    onPress();
  };

  return (
    <GlassSurface
      glassEffectStyle="regular"
      isInteractive={!disabled}
      tintColor={selected ? colors.primary : undefined}
      style={[
        styles.pillContainer,
        {
          borderRadius: radii.pill,
          borderColor: selected ? colors.primary : colors.border,
          borderWidth: supportsLiquidGlass() ? 0 : StyleSheet.hairlineWidth,
        },
        style,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected, disabled }}
        disabled={disabled}
        onPress={handlePress}
        testID={testID}
        style={({ pressed }) => [
          styles.pillPressable,
          { borderRadius: radii.pill },
          pressed && !disabled ? styles.pillPressed : null,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.pillLabel,
            {
              color: selected ? colors.primaryForeground : colors.foreground,
            },
          ]}
        >
          {label}
        </Text>
      </Pressable>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  fallbackBase: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  pillContainer: {
    overflow: "hidden",
  },
  pillPressable: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  pillPressed: {
    transform: [{ scale: 0.98 }],
  },
  pillLabel: {
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: -0.15,
  },
});
