import { GoogleIcon } from "@/components/brand/GoogleIcon";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import type { ProviderHealth } from "@nightswatch/shared";
import { Check, Copy, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const COPIED_MS = 1800;

const COLUMN_CLASS = "flex flex-col items-center gap-4";
const TILE_CLASS =
  "relative flex h-24 w-24 items-center justify-center rounded-[26px] border border-black/[0.06] bg-gradient-to-b from-white to-zinc-100 shadow-[0_1px_2px_rgba(0,0,0,0.06),0_8px_24px_-8px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.9)] dark:border-white/[0.08] dark:from-zinc-800 dark:to-zinc-900 dark:shadow-[0_1px_2px_rgba(0,0,0,0.5),0_10px_28px_-10px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.08)]";

function useCopied() {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  };
  return { copied, copy };
}

function CommandPill({ command }: { command: string }) {
  const { copied, copy } = useCopied();
  return (
    <button
      type="button"
      aria-label={copied ? `Copied ${command}` : `Copy ${command}`}
      title={command}
      onClick={() => void copy(command)}
      className="flex h-9 w-full cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 font-mono text-xs text-zinc-100 transition-colors hover:border-zinc-600 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-black/50 dark:hover:bg-black/30"
    >
      <span aria-hidden="true" className="text-success">
        $
      </span>
      <span className="min-w-0 flex-1 truncate text-left">{command}</span>
      {copied ? (
        <span className="flex shrink-0 items-center gap-1 font-sans text-success">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          Copied
        </span>
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
      )}
    </button>
  );
}

function GoogleSignIn({ command }: { command: string }) {
  const { copied, copy } = useCopied();
  return (
    <div className="flex w-full flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={() => void copy(command)}
        className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-input bg-white px-3 text-[13px] font-medium text-zinc-800 shadow-xs transition-colors hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
      >
        {copied ? (
          <>
            <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            Copied {command}
          </>
        ) : (
          <>
            <GoogleIcon />
            Sign in with Google
          </>
        )}
      </button>
      <span aria-live="polite" className="text-[11px] text-muted-foreground">
        {copied ? "Run in terminal" : <code className="font-mono">{command}</code>}
      </span>
    </div>
  );
}

function ProviderTile({ item }: { item: ProviderHealth }) {
  const name = PROVIDER_LABELS[item.provider];
  const connected = isConnected(item);

  return (
    <article aria-label={name} title={name} className={COLUMN_CLASS}>
      <div className={TILE_CLASS}>
        <ProviderIcon provider={item.provider} className="h-12 w-12" />
        {connected ? (
          <span
            role="img"
            aria-label="Connected"
            className="check-badge-enter absolute -top-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-success text-white ring-2 ring-background"
          >
            <Check className="h-4 w-4 stroke-[3]" aria-hidden="true" />
          </span>
        ) : null}
      </div>
      {connected ? null : item.provider === "agy" && item.installed ? (
        <GoogleSignIn command={item.loginCommand} />
      ) : (
        <CommandPill command={item.loginCommand} />
      )}
    </article>
  );
}

export function isConnected(item: ProviderHealth): boolean {
  return item.installed && item.authenticated;
}

/** One app tile per provider: a check once signed in, or the one command that signs it in. */
export function OnboardingProvidersStep({
  providers,
  isRefreshing,
  onRefresh,
}: {
  providers: readonly ProviderHealth[];
  isRefreshing: boolean;
  onRefresh: () => void;
}) {
  // Signing in happens in a terminal, so coming back to the window is when the status changes.
  useEffect(() => {
    window.addEventListener("focus", onRefresh);
    return () => window.removeEventListener("focus", onRefresh);
  }, [onRefresh]);

  return (
    <div className="space-y-6">
      <div className="mx-auto grid max-w-2xl grid-cols-1 items-start gap-5 sm:grid-cols-3">
        {providers.length > 0
          ? providers.map((item) => <ProviderTile key={item.provider} item={item} />)
          : [0, 1, 2].map((index) => (
              <div key={index} aria-hidden="true" className={COLUMN_CLASS}>
                <Skeleton className="h-24 w-24 rounded-[26px]" />
                <Skeleton className="h-9 w-full rounded-lg" />
              </div>
            ))}
      </div>
      <div className="flex justify-center">
        <Button variant="ghost" size="sm" disabled={isRefreshing} onClick={onRefresh}>
          <RefreshCw
            className={cn("h-3 w-3", isRefreshing && "animate-spin motion-reduce:animate-none")}
            aria-hidden="true"
          />
          {isRefreshing ? "Checking..." : "Refresh status"}
        </Button>
      </div>
    </div>
  );
}
