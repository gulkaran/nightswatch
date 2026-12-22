import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../theme/ThemeProvider";
import { GlassIconButton } from "./GlassIconButton";

export function SheetHeader({ title, onClose }: { title: string; onClose: () => void }) {
  const { colors, typography } = useTheme();
  return (
    <View style={styles.header}>
      <Text
        accessibilityRole="header"
        style={[typography.title, styles.title, { color: colors.foreground }]}
      >
        {title}
      </Text>
      <GlassIconButton icon="xmark" label="Close" onPress={onClose} testID="sheet-close" />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  title: {
    flex: 1,
  },
});
