import { Button } from "@/components/ui/button";
import {
  createExtensionPairingCode,
  fetchPairedExtensions,
  queryKeys,
  revokePairedExtension,
} from "@/lib/api";
import { formatRelativeTime } from "@nightswatch/shared";
import type { ExtensionPairingCode, PairedExtensionsResponse } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Puzzle } from "lucide-react";
import { useEffect, useState } from "react";
import { SettingsRow, SettingsSection } from "./SettingsPrimitives";

/** How often the list refreshes while a code is showing, so a new pairing appears on its own. */
const PAIRING_POLL_MS = 2_000;

interface ShownCode extends ExtensionPairingCode {
  /** Browsers paired before the code was shown. A new id means the code was just used. */
  knownIds: ReadonlySet<string>;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatAgo(iso: string): string {
  const relative = formatRelativeTime(iso);
  if (relative === "now") {
    return "just now";
  }
  return /^\d+[mhdw]$/.test(relative) ? `${relative} ago` : `on ${relative}`;
}

export function ExtensionPairingSection() {
  const queryClient = useQueryClient();
  const [shown, setShown] = useState<ShownCode | null>(null);
  const extensionsQuery = useQuery({
    queryKey: queryKeys.pairedExtensions,
    queryFn: () => fetchPairedExtensions(),
    refetchInterval: shown ? PAIRING_POLL_MS : false,
  });
  const extensions = extensionsQuery.data?.extensions ?? [];

  const engineUrl = shown?.engineUrl ?? window.location.origin;
  const codeMutation = useMutation({
    mutationFn: () => createExtensionPairingCode(),
    onSuccess: (code) =>
      setShown({ ...code, knownIds: new Set(extensions.map((extension) => extension.id)) }),
  });
  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokePairedExtension(id),
    onSuccess: (response) =>
      queryClient.setQueryData<PairedExtensionsResponse>(queryKeys.pairedExtensions, response),
  });

  // The code is spent once a new browser shows up, and useless once it expires.
  const justPaired = shown
    ? extensions.find((extension) => !shown.knownIds.has(extension.id))
    : null;
  useEffect(() => {
    if (justPaired) {
      setShown(null);
    }
  }, [justPaired]);
  useEffect(() => {
    if (!shown) {
      return;
    }
    const timer = setTimeout(() => setShown(null), Date.parse(shown.expiresAt) - Date.now());
    return () => clearTimeout(timer);
  }, [shown]);

  return (
    <SettingsSection
      title="Browser extension"
      icon={<Puzzle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      action={
        shown ? null : (
          <Button
            size="sm"
            variant="ghost"
            disabled={codeMutation.isPending}
            onClick={() => codeMutation.mutate()}
          >
            Pair extension
          </Button>
        )
      }
    >
      {shown && (
        <SettingsRow label="Nightswatch address">
          <output aria-label="Nightswatch address" className="break-all font-mono text-xs">
            {engineUrl}
          </output>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Copy Nightswatch address"
            onClick={() => void navigator.clipboard?.writeText(engineUrl)}
          >
            <Copy aria-hidden="true" />
          </Button>
        </SettingsRow>
      )}
      {shown ? (
        <SettingsRow label={`Pairing code, valid until ${formatTime(shown.expiresAt)}`}>
          <output
            aria-label="Pairing code"
            className="rounded-md bg-muted px-2.5 py-1 font-mono text-base tracking-[0.2em] text-foreground"
          >
            {shown.code}
          </output>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Copy pairing code"
            onClick={() => void navigator.clipboard?.writeText(shown.code)}
          >
            <Copy aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={codeMutation.isPending}
            onClick={() => codeMutation.mutate()}
          >
            New code
          </Button>
        </SettingsRow>
      ) : extensions.length === 0 ? (
        <p className="py-1 text-[13px] text-muted-foreground">No paired browsers</p>
      ) : null}

      {extensions.map((extension) => (
        <SettingsRow key={extension.id} label={extension.deviceName}>
          <span className="text-xs text-muted-foreground">
            {extension.lastUsedAt ? `Used ${formatAgo(extension.lastUsedAt)}` : "Never used"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="hover:text-error-foreground"
            aria-label={`Revoke ${extension.deviceName}`}
            disabled={revokeMutation.isPending}
            onClick={() => revokeMutation.mutate(extension.id)}
          >
            Revoke
          </Button>
        </SettingsRow>
      ))}

      {codeMutation.error || revokeMutation.error || extensionsQuery.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {(codeMutation.error ?? revokeMutation.error ?? extensionsQuery.error)?.message}
        </p>
      ) : null}
    </SettingsSection>
  );
}
