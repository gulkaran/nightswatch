import type { ApplicationDetail, FindingMatch, MatchBreakdown } from "@nightswatch/shared";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  type DescriptionBlock,
  type StatusTone,
  formatDescriptionBlocks,
  matchScoreTone,
  splitKeywordsByResume,
} from "../../lib/view-models";
import { useTheme } from "../../theme/ThemeProvider";
import { MatchScoreBadge } from "../MatchScoreBadge";
import { StatusBadge, toneColors } from "../StatusBadge";
import { Card, InfoCard, SectionTitle } from "../primitives";

/** The most points each signal can add, from `MatchBreakdownSchema`. */
const SIGNALS: readonly { key: keyof MatchBreakdown; label: string; max: number }[] = [
  { key: "skills", label: "Skills", max: 40 },
  { key: "relevance", label: "Relevance", max: 25 },
  { key: "title", label: "Title", max: 20 },
  { key: "freshness", label: "Freshness", max: 15 },
];

export function PostingSection({
  detail,
  findingMatch,
}: {
  detail: ApplicationDetail;
  /** Known only while the posting is still in Recent Findings. */
  findingMatch: FindingMatch | null;
}) {
  const { colors, typography } = useTheme();
  const { application, jobPosting, resumeScore, tailoredResume } = detail;

  const blocks = useMemo(
    () => formatDescriptionBlocks(jobPosting.description, jobPosting.keywordSpans),
    [jobPosting.description, jobPosting.keywordSpans],
  );
  const resumeJson = tailoredResume?.resumeJson ?? null;
  const keywords = useMemo(() => {
    if (resumeJson) {
      return {
        ...splitKeywordsByResume(jobPosting.keywordSpans, resumeJson),
        matchedTitle: "In your resume",
        missingTitle: "Not in your resume",
      };
    }
    return findingMatch
      ? {
          matched: findingMatch.matchedSkills.map((skill) => skill.label),
          missing: findingMatch.missingSkills.map((skill) => skill.label),
          matchedTitle: "Matched skills",
          missingTitle: "Missing skills",
        }
      : null;
  }, [findingMatch, jobPosting.keywordSpans, resumeJson]);

  const score = resumeScore?.after ?? findingMatch?.score ?? application.matchScore;
  const breakdown = resumeScore?.afterBreakdown ?? findingMatch?.breakdown ?? null;
  const barColor = toneColors(colors, matchScoreTone(score)).text;

  return (
    <View style={styles.section}>
      <Card style={styles.match}>
        <View style={styles.matchHeader}>
          <Text style={[typography.headline, { color: colors.foreground }]}>Match score</Text>
          <MatchScoreBadge score={score} />
        </View>
        {breakdown
          ? SIGNALS.map(({ key, label, max }) => (
              <View
                key={key}
                accessible
                accessibilityLabel={`${label}: ${Math.round(breakdown[key])} of ${max} points`}
                style={styles.signal}
              >
                <Text
                  style={[
                    typography.subheadline,
                    styles.signalLabel,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {label}
                </Text>
                <View style={[styles.track, { backgroundColor: colors.muted }]}>
                  <View
                    style={[
                      styles.fill,
                      {
                        backgroundColor: barColor,
                        width: `${Math.min(100, (breakdown[key] / max) * 100)}%`,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.points, { color: colors.mutedForeground }]}>
                  {Math.round(breakdown[key])}/{max}
                </Text>
              </View>
            ))
          : null}
        {keywords ? (
          <>
            <KeywordGroup title={keywords.matchedTitle} words={keywords.matched} tone="success" />
            <KeywordGroup title={keywords.missingTitle} words={keywords.missing} tone="muted" />
          </>
        ) : null}
      </Card>

      {blocks.length > 0 ? (
        <View style={styles.section}>
          <SectionTitle>Job description</SectionTitle>
          <View>
            {blocks.map((block) => (
              <DescriptionLine key={block.startOffset} block={block} />
            ))}
          </View>
        </View>
      ) : (
        <InfoCard title="No description" body="Open the posting to read it on the job board." />
      )}
    </View>
  );
}

function KeywordGroup({
  title,
  words,
  tone,
}: {
  title: string;
  words: readonly string[];
  tone: StatusTone;
}) {
  const { colors, typography } = useTheme();
  if (words.length === 0) {
    return null;
  }
  return (
    <View style={styles.keywords}>
      <Text style={[typography.caption, { color: colors.mutedForeground }]}>
        {title} · {words.length}
      </Text>
      <View style={styles.chips}>
        {words.map((word) => (
          <StatusBadge key={word} label={word} tone={tone} />
        ))}
      </View>
    </View>
  );
}

function DescriptionLine({ block }: { block: DescriptionBlock }) {
  const { colors, typography } = useTheme();
  let offset = block.startOffset;
  const runs = block.segments.map((segment) => {
    const key = offset;
    offset += segment.text.length;
    return segment.highlighted ? (
      <Text
        key={key}
        style={[styles.keyword, { color: colors.info, backgroundColor: colors.infoSurface }]}
      >
        {segment.text}
      </Text>
    ) : (
      segment.text
    );
  });

  if (block.kind === "heading") {
    return (
      <Text
        selectable
        accessibilityRole="header"
        style={[typography.headline, styles.heading, { color: colors.foreground }]}
      >
        {runs}
      </Text>
    );
  }
  const body = (
    <Text
      selectable
      style={[typography.body, styles.line, styles.flex, { color: colors.foreground }]}
    >
      {runs}
    </Text>
  );
  return block.kind === "bullet" ? (
    <View style={styles.bullet}>
      <Text style={[typography.body, styles.line, { color: colors.secondaryLabel }]}>•</Text>
      {body}
    </View>
  ) : (
    <View style={styles.paragraph}>{body}</View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 14,
  },
  flex: {
    flex: 1,
  },
  match: {
    padding: 14,
    gap: 10,
  },
  matchHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  signal: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  signalLabel: {
    width: 74,
  },
  track: {
    flex: 1,
    height: 5,
    borderRadius: 3,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 3,
  },
  points: {
    width: 42,
    textAlign: "right",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  keywords: {
    gap: 6,
    marginTop: 4,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  heading: {
    marginTop: 14,
    marginBottom: 4,
  },
  line: {
    lineHeight: 23,
  },
  paragraph: {
    flexDirection: "row",
    marginBottom: 8,
  },
  bullet: {
    flexDirection: "row",
    gap: 9,
    marginBottom: 5,
    paddingLeft: 4,
  },
  keyword: {
    fontWeight: "500",
  },
});
