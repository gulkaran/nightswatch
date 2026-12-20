import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { cn } from "@/lib/cn";
import type { CliProvider, ProviderHealth, ThinkingLevel } from "@nightswatch/shared";
import { Check, ChevronDown, Search, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const THINKING_LEVELS: readonly { value: ThinkingLevel; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "extra", label: "Extra" },
];

const PROVIDER_ORDER: readonly CliProvider[] = ["codex", "claude", "agy"];

const PROVIDER_DISPLAY_NAMES: Readonly<Record<CliProvider, string>> = {
  codex: "Codex",
  claude: "Claude",
  agy: "Antigravity",
};

const RAIL_INDICATOR_Y: Readonly<Record<"favorites" | CliProvider, number>> = {
  favorites: 14,
  codex: 58,
  claude: 94,
  agy: 130,
};

export function isProviderSelectable(entry: ProviderHealth | undefined): boolean {
  return Boolean(entry?.enabled && entry.installed && entry.authenticated);
}

export function resolveInitialPickerTab(
  providers: readonly ProviderHealth[],
  currentProvider: CliProvider,
): "favorites" | CliProvider {
  const hasFavorites = providers.some((entry) => entry.models.some((model) => model.favorite));
  if (hasFavorites) {
    return "favorites";
  }
  const byKey = new Map<CliProvider, ProviderHealth>(providers.map((p) => [p.provider, p]));
  if (isProviderSelectable(byKey.get(currentProvider))) {
    return currentProvider;
  }
  const firstSelectable = PROVIDER_ORDER.find((key) => isProviderSelectable(byKey.get(key)));
  return firstSelectable ?? "favorites";
}

export function getProviderUnavailableReason(
  provider: CliProvider,
  entry: ProviderHealth | undefined,
): string {
  const name = PROVIDER_DISPLAY_NAMES[provider];
  if (!entry || !entry.installed) {
    return `${name} is not installed`;
  }
  if (!entry.authenticated) {
    return `${name} is not connected`;
  }
  return `${name} is disabled in Providers`;
}

export function formatShortModelLabel(label: string): string {
  return label
    .replace(/^Gemini\s+/i, "")
    .replace(/\s*\((Low|Medium|High|XHigh|Extra)\)\s*$/i, "")
    .trim();
}

export function formatThinkingLevel(level: ThinkingLevel): string {
  switch (level) {
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "extra":
      return "Extra";
    default: {
      const _exhaustive: never = level;
      return _exhaustive;
    }
  }
}

export interface ModelPickerValue {
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
}

export function ModelPickerPopover({
  value,
  providers,
  disabled = false,
  placement = "below",
  ariaLabel,
  showThinkingLevel = true,
  onChange,
  onToggleFavorite,
}: {
  value: ModelPickerValue;
  providers: readonly ProviderHealth[];
  disabled?: boolean;
  /** Which side of the trigger the popover opens on. */
  placement?: "above" | "below";
  ariaLabel: string;
  /** Hide the thinking level for runs that use the model's default effort. */
  showThinkingLevel?: boolean;
  onChange: (next: ModelPickerValue) => void;
  onToggleFavorite?: (provider: CliProvider, modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"favorites" | CliProvider>(() =>
    resolveInitialPickerTab(providers, value.provider),
  );
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const providerByKey = useMemo(() => {
    const map = new Map<CliProvider, ProviderHealth>();
    for (const entry of providers) {
      map.set(entry.provider, entry);
    }
    return map;
  }, [providers]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => searchRef.current?.focus());

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  const currentModel = useMemo(() => {
    const providerEntry = providerByKey.get(value.provider);
    return providerEntry?.models.find((m) => m.id === value.model);
  }, [providerByKey, value.provider, value.model]);

  const currentModelLabel = useMemo(
    () => formatShortModelLabel(currentModel?.label ?? value.model),
    [currentModel, value.model],
  );

  const availableThinkingLevels = useMemo(() => {
    const supported = currentModel?.thinkingLevels;
    if (!supported || supported.length === 0) {
      return THINKING_LEVELS;
    }
    const allowed = new Set(supported);
    return THINKING_LEVELS.filter((level) => allowed.has(level.value));
  }, [currentModel]);

  const displayedModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list: Array<{
      provider: CliProvider;
      id: string;
      label: string;
      shortLabel: string;
      favorite: boolean;
      selectable: boolean;
      unavailableReason: string | null;
      thinkingLevels?: readonly ThinkingLevel[];
    }> = [];

    for (const providerKey of PROVIDER_ORDER) {
      const entry = providerByKey.get(providerKey);
      if (!entry) {
        continue;
      }
      if (activeTab !== "favorites" && activeTab !== providerKey) {
        continue;
      }
      const selectable = isProviderSelectable(entry);
      const unavailableReason = selectable
        ? null
        : getProviderUnavailableReason(providerKey, entry);

      for (const model of entry.models) {
        if (activeTab === "favorites" && !model.favorite) {
          continue;
        }
        const shortLabel = formatShortModelLabel(model.label);
        if (
          query.length > 0 &&
          !model.label.toLowerCase().includes(query) &&
          !model.id.toLowerCase().includes(query) &&
          !shortLabel.toLowerCase().includes(query)
        ) {
          continue;
        }
        list.push({
          provider: providerKey,
          id: model.id,
          label: model.label,
          shortLabel,
          favorite: model.favorite,
          selectable,
          unavailableReason,
          thinkingLevels: model.thinkingLevels,
        });
      }
    }
    return list;
  }, [providerByKey, activeTab, search]);

  const handleToggleOpen = () => {
    setOpen((prev) => {
      if (!prev) {
        setActiveTab(resolveInitialPickerTab(providers, value.provider));
        setSearch("");
      }
      return !prev;
    });
  };

  const indicatorY = RAIL_INDICATOR_Y[activeTab];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={handleToggleOpen}
        className={cn(
          "inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-transparent bg-transparent px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45",
          open && "bg-accent",
        )}
      >
        <ProviderIcon provider={value.provider} className="h-3.5 w-3.5" />
        <span className="max-w-[160px] truncate">{currentModelLabel}</span>
        {showThinkingLevel ? (
          <span className="text-muted-foreground">{formatThinkingLevel(value.thinkingLevel)}</span>
        ) : null}
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      </button>

      {open ? (
        <div
          aria-label="Choose model and thinking level"
          className={cn(
            "absolute right-0 z-50 flex max-w-[92vw] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl",
            placement === "above" ? "bottom-full mb-1.5" : "top-full mt-1.5",
            showThinkingLevel ? "w-[460px]" : "w-[340px]",
          )}
        >
          {/* Leftmost provider icon rail */}
          <div className="relative flex w-11 shrink-0 flex-col items-center border-r border-border bg-card/70 py-2">
            <span
              aria-hidden="true"
              style={{ transform: `translateY(${indicatorY}px)` }}
              className="pointer-events-none absolute top-0 right-0 h-5 w-0.5 rounded-full bg-primary transition-transform duration-220 ease-[cubic-bezier(0.45,0,0.2,1)] motion-reduce:transition-none"
            />

            <button
              type="button"
              aria-label="Favorite models"
              onClick={() => setActiveTab("favorites")}
              className={cn(
                "flex h-8 w-full cursor-pointer items-center justify-center",
                activeTab === "favorites"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Star
                className={cn("h-4 w-4", activeTab === "favorites" && "fill-current")}
                aria-hidden="true"
              />
            </button>

            <div className="flex h-3 w-full items-center justify-center">
              <div className="h-px w-6 bg-border" />
            </div>

            <div className="flex w-full flex-col gap-1">
              {PROVIDER_ORDER.map((providerKey) => {
                const entry = providerByKey.get(providerKey);
                const selectable = isProviderSelectable(entry);
                const selected = activeTab === providerKey;
                const reason = selectable
                  ? PROVIDER_DISPLAY_NAMES[providerKey]
                  : getProviderUnavailableReason(providerKey, entry);
                return (
                  <button
                    key={providerKey}
                    type="button"
                    aria-label={`Filter ${providerKey} models`}
                    title={reason}
                    disabled={!selectable}
                    onClick={() => {
                      if (selectable) {
                        setActiveTab(providerKey);
                      }
                    }}
                    className={cn(
                      "flex h-8 w-full items-center justify-center",
                      !selectable
                        ? "cursor-not-allowed opacity-25"
                        : selected
                          ? "cursor-pointer opacity-100"
                          : "cursor-pointer opacity-55 hover:opacity-90",
                    )}
                  >
                    <ProviderIcon provider={providerKey} className="h-4 w-4" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Middle model search & list */}
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-col",
              showThinkingLevel && "border-r border-border",
            )}
          >
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search models..."
                aria-label="Search models"
                className="w-full bg-transparent text-xs text-foreground placeholder:text-placeholder focus:outline-none"
              />
            </div>

            <ul className="max-h-64 flex-1 overflow-y-auto p-1 [contain:layout_style_paint]">
              {displayedModels.length === 0 ? (
                <li className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {activeTab === "favorites"
                    ? "Star models to pin them here."
                    : "No matching models."}
                </li>
              ) : (
                displayedModels.map((item) => {
                  const isSelected = value.provider === item.provider && value.model === item.id;
                  return (
                    <li key={`${item.provider}:${item.id}`}>
                      <div
                        className={cn(
                          "group flex items-center justify-between gap-2 rounded-md px-2 py-1.5",
                          !item.selectable
                            ? "opacity-45"
                            : isSelected
                              ? "bg-accent text-foreground"
                              : "hover:bg-accent/60",
                        )}
                      >
                        <button
                          type="button"
                          disabled={!item.selectable}
                          title={item.unavailableReason ?? undefined}
                          onClick={() => {
                            if (!item.selectable) {
                              return;
                            }
                            const supported = item.thinkingLevels;
                            const nextThinkingLevel =
                              supported &&
                              supported.length > 0 &&
                              !supported.includes(value.thinkingLevel)
                                ? supported.includes("medium")
                                  ? "medium"
                                  : (supported[0] ?? value.thinkingLevel)
                                : value.thinkingLevel;
                            onChange({
                              provider: item.provider,
                              model: item.id,
                              thinkingLevel: nextThinkingLevel,
                            });
                            if (!showThinkingLevel) {
                              setOpen(false);
                            }
                          }}
                          className={cn(
                            "flex min-w-0 flex-1 items-center gap-2 text-left",
                            item.selectable ? "cursor-pointer" : "cursor-not-allowed",
                          )}
                        >
                          <ProviderIcon provider={item.provider} className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.shortLabel}
                          </span>
                        </button>
                        {onToggleFavorite ? (
                          <button
                            type="button"
                            aria-label={
                              item.favorite
                                ? `Unstar ${item.shortLabel}`
                                : `Star ${item.shortLabel}`
                            }
                            onClick={(event) => {
                              event.stopPropagation();
                              onToggleFavorite(item.provider, item.id);
                            }}
                            className="shrink-0 cursor-pointer p-0.5 text-muted-foreground hover:text-warning"
                          >
                            <Star
                              className={cn(
                                "h-3.5 w-3.5",
                                item.favorite
                                  ? "fill-warning text-warning"
                                  : "opacity-0 group-hover:opacity-70",
                              )}
                              aria-hidden="true"
                            />
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
          </div>

          {/* Right thinking level pane */}
          <div className={cn("flex w-36 shrink-0 flex-col", !showThinkingLevel && "hidden")}>
            <div className="flex h-9 shrink-0 items-center border-b border-border px-3 text-2xs">
              <span className="whitespace-nowrap font-medium text-muted-foreground">
                Thinking Level
              </span>
            </div>
            <ul className="space-y-0.5 p-1">
              {availableThinkingLevels.map((level) => {
                const isSelected = value.thinkingLevel === level.value;
                const currentProviderSelectable = isProviderSelectable(
                  providerByKey.get(value.provider),
                );
                return (
                  <li key={level.value}>
                    <button
                      type="button"
                      disabled={!currentProviderSelectable}
                      onClick={() => {
                        if (!currentProviderSelectable) {
                          return;
                        }
                        onChange({
                          provider: value.provider,
                          model: value.model,
                          thinkingLevel: level.value,
                        });
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs",
                        !currentProviderSelectable
                          ? "cursor-not-allowed text-muted-foreground/50"
                          : isSelected
                            ? "cursor-pointer bg-accent font-medium text-foreground"
                            : "cursor-pointer text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      <span>{level.label}</span>
                      {isSelected ? (
                        <Check className="h-3.5 w-3.5 text-foreground" aria-hidden="true" />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
