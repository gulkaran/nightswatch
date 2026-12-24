import { deriveCompanyDomain } from "@nightswatch/shared";
import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { useSession } from "../state/SessionProvider";
import { useLogoVersion } from "../state/queries";
import { useTheme } from "../theme/ThemeProvider";

interface LogoSource {
  uri: string;
  headers?: Record<string, string>;
}

export function CompanyAvatar({
  company,
  companyLogoUrl,
  postingUrl,
  size = 36,
}: {
  company: string;
  companyLogoUrl?: string | null;
  postingUrl?: string | null;
  size?: number;
}) {
  const { client } = useSession();
  const logoVersion = useLogoVersion();
  const { scheme } = useTheme();

  const sources: LogoSource[] = [];
  const directUrl = companyLogoUrl?.trim();
  if (directUrl) {
    // Third-party hosts must never receive the device token.
    sources.push({ uri: directUrl });
  }
  const domain = deriveCompanyDomain(company, postingUrl);
  if (client && domain && logoVersion) {
    sources.push({
      uri: client.logoUrl(domain, logoVersion, scheme),
      headers: client.buildAuthorizedHeaders(),
    });
  }

  return (
    <AvatarImage
      key={sources.map((source) => source.uri).join("\n")}
      sources={sources}
      initial={company.trim().charAt(0).toUpperCase() || "?"}
      size={size}
    />
  );
}

function AvatarImage({
  sources,
  initial,
  size,
}: {
  sources: LogoSource[];
  initial: string;
  size: number;
}) {
  const { colors } = useTheme();
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const source = sources[index];

  return (
    <View
      accessibilityElementsHidden
      style={[
        styles.frame,
        {
          width: size,
          height: size,
          borderRadius: size * 0.26,
          backgroundColor: colors.elevated,
          borderColor: colors.border,
        },
      ]}
    >
      {loaded ? null : (
        <Text style={[styles.initial, { color: colors.mutedForeground, fontSize: size * 0.42 }]}>
          {initial}
        </Text>
      )}
      {source ? (
        <Image
          key={source.uri}
          source={source}
          resizeMode="contain"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setIndex((current) => current + 1);
          }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
  },
  initial: {
    fontWeight: "600",
  },
});
