import { View } from "react-native";
import { matchScoreTone } from "../lib/view-models";
import { StatusBadge } from "./StatusBadge";

export function MatchScoreBadge({ score }: { score: number }) {
  return (
    <View accessible accessibilityLabel={`Match score ${score} out of 100`}>
      <StatusBadge label={String(score)} tone={matchScoreTone(score)} />
    </View>
  );
}
