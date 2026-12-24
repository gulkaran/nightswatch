import { GoogleIcon } from "@/components/brand/GoogleIcon";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { STEP_CARD_CLASS } from "@/components/onboarding/step-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import type { CliProvider, ProviderHealth } from "@nightswatch/shared";
import { Check, Copy, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const COPIED_MS = 1800;

const CARD_CLASS = cn(STEP_CARD_CLASS, "flex min-h-56 flex-col items-center px-4 pt-6 pb-4");
const LOGO_CLASS =
  "relative flex h-14 w-14 items-center justify-center rounded-2xl border border-input bg-background dark:bg-white/[0.06]";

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

/** A command drawn as a terminal prompt. Clicking anywhere on it copies the command. */
function CommandPill({ command }: { command: string }) {
  const { copied, copy } = useCopied();
  return (
    <button
      type="button"
      aria-label={copied ? `Copied ${command}` : `Copy ${command}`}
      title={command}
      onClick={() => void copy(command)}
      className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 font-mono text-xs text-zinc-100 transition-colors hover:border-zinc-600 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-black/50 dark:hover:bg-black/30"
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

/** Google's sign-in button, except that `agy login` has to run in a terminal, so it copies that. */
function GoogleSignIn({ command }: { command: string }) {
  const { copied, copy } = useCopied();
  return (
    <div className="flex w-full flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={() => void copy(command)}
        className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-[13px] font-medium text-zinc-800 shadow-xs transition-colors hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-transparent dark:hover:bg-zinc-200"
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

function ProviderCard({
  item,
  isSigningOut,
  onLogout,
}: {
  item: ProviderHealth;
  isSigningOut: boolean;
  onLogout: () => void;
}) {
  const name = PROVIDER_LABELS[item.provider];
  const connected = isConnected(item);

  return (
    <article aria-label={name} className={CARD_CLASS}>
      <div className={LOGO_CLASS}>
        <ProviderIcon provider={item.provider} className="h-7 w-7" />
        {connected ? (
          <span
            role="img"
            aria-label="Connected"
            className="check-badge-enter absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-success text-white ring-2 ring-card"
          >
            <Check className="h-3 w-3 stroke-[3]" aria-hidden="true" />
          </span>
        ) : null}
      </div>
      <h2 className="mt-3 text-[15px] font-semibold tracking-tight text-foreground">{name}</h2>
      <p className="max-w-full truncate text-xs text-muted-foreground first-letter:uppercase">
        {connected
          ? (item.authDetail ?? "Connected")
          : item.installed
            ? "Not signed in"
            : "CLI not installed"}
      </p>
      <div className="mt-4 flex min-h-9 w-full justify-center">
        {!connected ? (
          item.provider === "agy" && item.installed ? (
            <GoogleSignIn command={item.loginCommand} />
          ) : (
            <CommandPill command={item.loginCommand} />
          )
        ) : item.logoutSupported ? (
          <Button
            variant="ghost"
            aria-label={`Sign out of ${name}`}
            disabled={isSigningOut}
            onClick={onLogout}
          >
            {isSigningOut ? "Signing out..." : "Sign out"}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

export function isConnected(item: ProviderHealth): boolean {
  return item.installed && item.authenticated;
}

/** One card per provider: signed in with its account, or the one command that signs it in. */
export function OnboardingProvidersStep({
  providers,
  isRefreshing,
  signingOut,
  onRefresh,
  onLogout,
}: {
  providers: readonly ProviderHealth[];
  isRefreshing: boolean;
  signingOut: CliProvider | null;
  onRefresh: () => void;
  onLogout: (provider: CliProvider) => void;
}) {
  // Signing in happens in a terminal, so coming back to the window is when the status changes.
  useEffect(() => {
    window.addEventListener("focus", onRefresh);
    return () => window.removeEventListener("focus", onRefresh);
  }, [onRefresh]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {providers.length > 0
          ? providers.map((item) => (
              <ProviderCard
                key={item.provider}
                item={item}
                isSigningOut={signingOut === item.provider}
                onLogout={() => onLogout(item.provider)}
              />
            ))
          : [0, 1, 2].map((index) => (
              <div key={index} aria-hidden="true" className={CARD_CLASS}>
                <Skeleton className="h-14 w-14 rounded-2xl" />
                <Skeleton className="mt-3 h-5 w-20" />
                <Skeleton className="mt-1 h-3 w-24" />
                <Skeleton className="mt-4 h-9 w-full rounded-lg" />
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
