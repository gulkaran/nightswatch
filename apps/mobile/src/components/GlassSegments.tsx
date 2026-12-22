import { ScrollView, StyleSheet } from "react-native";
import { GlassPillButton } from "./GlassSurface";

export interface GlassSegment<T extends string> {
  value: T;
  label: string;
  testID: string;
}

export function GlassSegments<T extends string>({
  segments,
  selected,
  onSelect,
}: {
  segments: readonly GlassSegment<T>[];
  selected: T;
  onSelect: (value: T) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.scroller}
      contentContainerStyle={styles.row}
    >
      {segments.map((segment) => (
        <GlassPillButton
          key={segment.value}
          label={segment.label}
          selected={segment.value === selected}
          onPress={() => onSelect(segment.value)}
          testID={segment.testID}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroller: {
    flexGrow: 0,
    overflow: "visible",
  },
  row: {
    gap: 8,
  },
});
