import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import type { CliProvider, ProviderHealth } from "@nightswatch/shared";
import { Check, Copy, LogOut, RefreshCw, Star } from "lucide-react";
import { useEffect, useState } from "react";

function formatProviderName(provider: CliProvider): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "claude":
      return "Claude";
    case "agy":
      return "Antigravity";
    default: {
      const _exhaustive: never = provider;
      return _exhaustive;
    }
  }
}

function getStatusLine(item: ProviderHealth): string {
  if (!item.installed) {
    return "Not installed";
  }
  if (item.authenticated) {
    return item.authDetail ? `Authenticated · ${item.authDetail}` : "Authenticated";
  }
  return "Not authenticated";
}

export interface ProvidersStepProps {
  providers: readonly ProviderHealth[];
  isRefreshing: boolean;
  busyProvider: CliProvider | null;
  actionError: string | null;
  compact?: boolean;
  onRefresh: () => void;
  onToggleEnabled: (provider: CliProvider, enabled: boolean) => void;
  onToggleFavoriteModel: (provider: CliProvider, modelId: string) => void;
  onLogout: (provider: CliProvider) => void;
}

export function ProvidersStep({
  providers,
  isRefreshing,
  busyProvider,
  actionError,
  compact = false,
  onRefresh,
  onToggleEnabled,
  onToggleFavoriteModel,
  onLogout,
}: ProvidersStepProps) {
  const [selectedProvider, setSelectedProvider] = useState<CliProvider>("codex");
  const [copiedProvider, setCopiedProvider] = useState<CliProvider | null>(null);

  useEffect(() => {
    if (providers.length === 0) {
      return;
    }
    if (!providers.some((item) => item.provider === selectedProvider)) {
      const first = providers[0];
      if (first) {
        setSelectedProvider(first.provider);
      }
    }
  }, [providers, selectedProvider]);

  const active =
    providers.find((item) => item.provider === selectedProvider) ?? providers[0] ?? null;

  const handleCopyCommand = async (provider: CliProvider, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedProvider(provider);
      setTimeout(() => {
        setCopiedProvider((prev) => (prev === provider ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts.
    }
  };

  if (providers.length === 0) {
    return (
      <div
        aria-label="Loading providers"
        className={cn(
          "grid grid-cols-1 overflow-hidden rounded-xl",
          compact ? "gap-4 md:grid-cols-[205px_1fr]" : "context-glass md:grid-cols-[270px_1fr]",
        )}
      >
        {/* Left provider list skeleton */}
        <div
          className={cn(
            compact
              ? "flex flex-col gap-0.5"
              : "divide-y divide-border border-b border-border md:border-r md:border-b-0",
          )}
        >
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className={cn(
                "flex items-center justify-between gap-2.5",
                compact ? "rounded-lg px-2.5 py-2" : "px-4 py-3.5",
              )}
            >
              <div className={cn("flex min-w-0 flex-1 items-start", compact ? "gap-2" : "gap-3")}>
                <Skeleton
                  className={cn("mt-0.5 shrink-0 rounded-full", compact ? "h-4 w-4" : "h-5 w-5")}
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-3 w-12" />
                  </div>
                  <Skeleton className="h-3 w-32" />
                </div>
              </div>
              <Skeleton className="h-5 w-9 shrink-0 rounded-full" />
            </div>
          ))}
        </div>

        {/* Right provider detail skeleton */}
        <div className={cn(compact ? "space-y-4" : "divide-y divide-border")}>
          <div className={cn("space-y-3", compact ? "py-1" : "p-4")}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Skeleton className={cn("rounded-full", compact ? "h-4 w-4" : "h-5 w-5")} />
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-3 w-12" />
              </div>
              <div className="flex items-center gap-2">
                <Skeleton className="h-5 w-24 rounded-full" />
                <Skeleton className="h-6 w-6 rounded-md" />
              </div>
            </div>
            <div
              className={cn(
                "flex items-center justify-between gap-3 rounded-lg border border-border",
                compact ? "px-3 py-2" : "px-3.5 py-2.5",
              )}
            >
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-7 w-20 rounded-md" />
            </div>
          </div>

          <div className={cn("space-y-2.5", compact ? "py-1" : "p-4")}>
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-14" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <div
              className={cn(
                compact
                  ? "space-y-1"
                  : "divide-y divide-border overflow-hidden rounded-lg border border-border",
              )}
            >
              {[0, 1, 2, 3, 4].map((index) => (
                <div
                  key={index}
                  className={cn(
                    "flex items-center justify-between gap-3",
                    compact ? "px-2 py-1" : "px-3.5 py-2.5",
                  )}
                >
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-4 w-4 rounded-sm" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {actionError ? (
        <p
          role="alert"
          className="rounded-lg border border-error/30 bg-error-surface px-3.5 py-2.5 text-sm text-error-foreground"
        >
          {actionError}
        </p>
      ) : null}

      <div
        className={cn(
          "grid grid-cols-1 overflow-hidden rounded-xl",
          compact ? "gap-4 md:grid-cols-[205px_1fr]" : "context-glass md:grid-cols-[270px_1fr]",
        )}
      >
        {/* Left provider list */}
        <div
          role="tablist"
          aria-label="Providers"
          className={cn(
            compact
              ? "flex flex-col gap-0.5"
              : "divide-y divide-border border-b border-border md:border-r md:border-b-0",
          )}
        >
          {providers.map((item) => {
            const isSelected = active?.provider === item.provider;
            const isBusy = busyProvider === item.provider;
            return (
              <div
                key={item.provider}
                className={cn(
                  "flex items-center justify-between gap-2.5 transition-colors",
                  compact ? "rounded-lg px-2.5 py-2" : "px-4 py-3.5",
                  isSelected ? "bg-accent" : "hover:bg-accent/50",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedProvider(item.provider)}
                  className={cn(
                    "flex min-w-0 flex-1 cursor-pointer items-start text-left focus-visible:outline-none",
                    compact ? "gap-2" : "gap-3",
                  )}
                >
                  <ProviderIcon
                    provider={item.provider}
                    className={cn("mt-0.5", compact ? "h-4 w-4" : "h-5 w-5")}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "truncate font-semibold text-foreground",
                          compact ? "text-[13px]" : "text-[15px]",
                        )}
                      >
                        {formatProviderName(item.provider)}
                      </span>
                      {item.version ? (
                        <span
                          className={cn(
                            "font-mono text-muted-foreground",
                            compact ? "text-2xs" : "text-xs",
                          )}
                        >
                          v{item.version}
                        </span>
                      ) : null}
                    </div>
                    <div
                      className={cn(
                        "mt-0.5 flex items-center gap-1.5 text-muted-foreground",
                        compact ? "text-2xs" : "text-xs",
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          !item.installed
                            ? "bg-muted-foreground/50"
                            : item.authenticated
                              ? "bg-success"
                              : "bg-error",
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate">{getStatusLine(item)}</span>
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={item.enabled}
                  aria-label={`Enable ${formatProviderName(item.provider)}`}
                  disabled={isBusy}
                  onClick={() => onToggleEnabled(item.provider, !item.enabled)}
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45",
                    item.enabled ? "bg-primary" : "bg-muted-foreground/25",
                  )}
                >
                  <span
                    className={cn(
                      "pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform",
                      item.enabled ? "translate-x-4.5" : "translate-x-0.5",
                    )}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* Right provider detail */}
        {active ? (
          <div className={cn(compact ? "space-y-4" : "divide-y divide-border")}>
            {/* Header + Account */}
            <div className={cn("space-y-2.5", compact ? "py-1" : "p-4")}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ProviderIcon
                    provider={active.provider}
                    className={compact ? "h-4 w-4" : "h-5 w-5"}
                  />
                  <h3
                    className={cn(
                      "font-semibold text-foreground",
                      compact ? "text-[13px]" : "text-base",
                    )}
                  >
                    {formatProviderName(active.provider)}
                  </h3>
                  {active.version ? (
                    <span
                      className={cn(
                        "font-mono text-muted-foreground",
                        compact ? "text-2xs" : "text-xs",
                      )}
                    >
                      v{active.version}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge
                    variant={
                      !active.installed ? "secondary" : active.authenticated ? "matched" : "missing"
                    }
                  >
                    {!active.installed
                      ? "Not installed"
                      : active.authenticated
                        ? "Authenticated"
                        : "Not authenticated"}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Refresh provider status"
                    onClick={onRefresh}
                    disabled={isRefreshing}
                  >
                    <RefreshCw
                      className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")}
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              </div>

              <div
                className={cn(
                  "space-y-2 rounded-lg border border-border bg-secondary/40",
                  compact ? "px-3 py-2" : "px-3.5 py-2.5",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className={cn("text-muted-foreground", compact ? "text-xs" : "text-sm")}>
                      {!active.installed
                        ? `Binary "${active.binary}" was not found on PATH.`
                        : active.authenticated
                          ? active.authDetail
                            ? `Signed in · ${active.authDetail}`
                            : "Signed in"
                          : "Run this command in your terminal, then refresh."}
                    </p>
                  </div>
                  {active.installed && active.authenticated && active.logoutSupported ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyProvider === active.provider}
                      onClick={() => onLogout(active.provider)}
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign out
                    </Button>
                  ) : null}
                </div>

                {!active.authenticated ? (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-1.5">
                    <code className="truncate font-mono text-sm text-foreground">
                      {active.loginCommand}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Copy ${active.provider} login command`}
                      onClick={() => void handleCopyCommand(active.provider, active.loginCommand)}
                    >
                      {copiedProvider === active.provider ? (
                        <Check className="h-3.5 w-3.5 text-success-foreground" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Models */}
            <div className={cn("space-y-2", compact ? "py-1" : "p-4")}>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn("font-medium text-foreground", compact ? "text-xs" : "text-sm")}
                >
                  Models
                </span>
                <Badge variant="secondary">
                  {active.models.filter((model) => model.favorite).length} starred
                </Badge>
              </div>

              <ul
                className={cn(
                  "overflow-y-auto",
                  compact
                    ? "max-h-56"
                    : "max-h-56 divide-y divide-border rounded-lg border border-border",
                )}
              >
                {active.models.map((model) => (
                  <li
                    key={model.id}
                    className={cn(
                      "flex items-center justify-between gap-3",
                      compact ? "rounded-md px-2 py-1 hover:bg-accent/50" : "px-3.5 py-2",
                    )}
                  >
                    <span
                      className={cn(
                        "truncate font-medium text-foreground",
                        compact ? "text-xs" : "text-[15px]",
                      )}
                    >
                      {model.label}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={
                        model.favorite ? `Unfavourite ${model.label}` : `Favourite ${model.label}`
                      }
                      aria-pressed={model.favorite}
                      disabled={busyProvider === active.provider}
                      onClick={() => onToggleFavoriteModel(active.provider, model.id)}
                    >
                      <Star
                        className={cn(
                          "h-4 w-4 transition-colors",
                          model.favorite ? "fill-warning text-warning" : "text-muted-foreground",
                        )}
                        aria-hidden="true"
                      />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center p-10 text-base text-muted-foreground">
            Loading providers...
          </div>
        )}
      </div>
    </div>
  );
}
