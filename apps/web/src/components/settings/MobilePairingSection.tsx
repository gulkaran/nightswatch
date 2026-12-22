import { Button } from "@/components/ui/button";
import {
  createMobilePairingCode,
  fetchPairedMobileDevices,
  queryKeys,
  revokePairedMobileDevice,
} from "@/lib/api";
import {
  type MobilePairingCode,
  type PairedMobileDevicesResponse,
  buildMobilePairingUrl,
  formatRelativeTime,
  normalizeMobileServerOrigin,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { SettingsRow, SettingsSection } from "./SettingsPrimitives";

const PAIRING_POLL_MS = 2_000;
const QR_MARGIN = 2;

interface ShownCode extends MobilePairingCode {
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

function buildQrSvgPath(value: string): { totalSize: number; pathData: string } {
  const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
  const { size } = qr.modules;
  const commands: string[] = [];

  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (!qr.modules.get(row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < size && qr.modules.get(row, col)) {
        col += 1;
      }
      const runLength = col - start;
      commands.push(`M${start + QR_MARGIN} ${row + QR_MARGIN}h${runLength}v1h-${runLength}z`);
    }
  }

  return {
    totalSize: size + QR_MARGIN * 2,
    pathData: commands.join(""),
  };
}

export function MobilePairingSection() {
  const queryClient = useQueryClient();
  const [shown, setShown] = useState<ShownCode | null>(null);
  const devicesQuery = useQuery({
    queryKey: queryKeys.pairedMobileDevices,
    queryFn: () => fetchPairedMobileDevices(),
    refetchInterval: shown ? PAIRING_POLL_MS : false,
  });
  const devices = devicesQuery.data?.devices ?? [];

  const engineUrl =
    shown?.engineUrl ?? (typeof window !== "undefined" ? window.location.origin : "");
  const codeMutation = useMutation({
    mutationFn: () => createMobilePairingCode(),
    onSuccess: (code) =>
      setShown({ ...code, knownIds: new Set(devices.map((device) => device.id)) }),
  });
  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokePairedMobileDevice(id),
    onSuccess: (response) =>
      queryClient.setQueryData<PairedMobileDevicesResponse>(
        queryKeys.pairedMobileDevices,
        response,
      ),
  });

  const justPaired = shown ? devices.find((device) => !shown.knownIds.has(device.id)) : null;
  useEffect(() => {
    if (justPaired) {
      setShown(null);
    }
  }, [justPaired]);

  useEffect(() => {
    if (!shown) {
      return;
    }
    const remainingMs = Math.max(0, Date.parse(shown.expiresAt) - Date.now());
    const timer = setTimeout(() => setShown(null), remainingMs);
    return () => clearTimeout(timer);
  }, [shown]);

  const qrSvg = useMemo(() => {
    if (!shown || !normalizeMobileServerOrigin(engineUrl)) {
      return null;
    }
    return buildQrSvgPath(buildMobilePairingUrl(engineUrl, shown.code));
  }, [engineUrl, shown]);

  return (
    <SettingsSection
      title="iOS app"
      icon={<Smartphone className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      action={
        shown ? null : (
          <Button
            size="sm"
            variant="ghost"
            disabled={codeMutation.isPending}
            onClick={() => codeMutation.mutate()}
          >
            Pair iOS app
          </Button>
        )
      }
    >
      {shown && qrSvg ? (
        <SettingsRow label="QR code" className="sm:items-start">
          <div className="rounded-lg border border-border bg-white p-2">
            <svg
              role="img"
              aria-label="iOS pairing QR code"
              viewBox={`0 0 ${qrSvg.totalSize} ${qrSvg.totalSize}`}
              shapeRendering="crispEdges"
              className="block h-36 w-36"
            >
              <rect width={qrSvg.totalSize} height={qrSvg.totalSize} fill="#ffffff" />
              <path d={qrSvg.pathData} fill="#000000" />
            </svg>
          </div>
        </SettingsRow>
      ) : null}

      {shown ? (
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
      ) : null}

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
      ) : devices.length === 0 ? (
        <p className="py-1 text-[13px] text-muted-foreground">No paired devices</p>
      ) : null}

      {devices.map((device) => (
        <SettingsRow key={device.id} label={device.deviceName}>
          <span className="text-xs text-muted-foreground">
            {device.lastUsedAt ? `Used ${formatAgo(device.lastUsedAt)}` : "Never used"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="hover:text-error-foreground"
            aria-label={`Revoke ${device.deviceName}`}
            disabled={revokeMutation.isPending}
            onClick={() => revokeMutation.mutate(device.id)}
          >
            Revoke
          </Button>
        </SettingsRow>
      ))}

      {codeMutation.error || revokeMutation.error || devicesQuery.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {(codeMutation.error ?? revokeMutation.error ?? devicesQuery.error)?.message}
        </p>
      ) : null}
    </SettingsSection>
  );
}
