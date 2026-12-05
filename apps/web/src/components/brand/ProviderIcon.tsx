import { cn } from "@/lib/cn";
import type { CliProvider } from "@nightswatch/shared";

const PROVIDER_LABELS: Record<CliProvider, string> = {
  claude: "Claude",
  codex: "Codex",
  agy: "Antigravity",
};

function ProviderGlyph({ provider }: { provider: CliProvider }) {
  switch (provider) {
    case "claude":
      return (
        <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6 6 18" />
        </g>
      );
    case "codex":
      return (
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="16" rx="4" />
          <path d="m7.5 10 2.5 2-2.5 2M12.5 15h4" />
        </g>
      );
    case "agy":
      return (
        <path
          d="M4 20.5c2.4-.4 3.6-2.6 4.6-5.6L12 4l3.4 10.9c1 3 2.2 5.2 4.6 5.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    default: {
      const _exhaustive: never = provider;
      return _exhaustive;
    }
  }
}

/** Small monochrome mark for the CLI provider that ran an application's latest stage. */
export function ProviderIcon({
  provider,
  className,
}: {
  provider: CliProvider;
  className?: string;
}) {
  const label = PROVIDER_LABELS[provider];
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-label={label}
      className={cn("h-3.5 w-3.5 shrink-0", className)}
    >
      <title>{label}</title>
      <ProviderGlyph provider={provider} />
    </svg>
  );
}
