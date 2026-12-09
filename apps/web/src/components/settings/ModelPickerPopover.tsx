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

export function formatShortModelLabel(label: string): string {
  return label
    .replace(/^Gemini\s+/i, "")
    .replace(/\s*\((Low|Medium|High|Extra)\)\s*$/i, "")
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
  ariaLabel,
  onChange,
  onToggleFavorite,
}: {
  value: ModelPickerValue;
  providers: readonly ProviderHealth[];
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: ModelPickerValue) => void;
  onToggleFavorite?: (provider: CliProvider, modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"favorites" | CliProvider>(value.provider);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setActiveTab(value.provider);
    setSearch("");
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20);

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
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, value.provider]);

  const currentModelLabel = useMemo(() => {
    const providerEntry = providers.find((p) => p.provider === value.provider);
    const found = providerEntry?.models.find((m) => m.id === value.model);
    return formatShortModelLabel(found?.label ?? value.model);
  }, [providers, value.provider, value.model]);

  const displayedModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list: Array<{
      provider: CliProvider;
      id: string;
      label: string;
      shortLabel: string;
      favorite: boolean;
    }> = [];

    for (const providerKey of PROVIDER_ORDER) {
      const entry = providers.find((p) => p.provider === providerKey);
      if (!entry) {
        continue;
      }
      if (activeTab !== "favorites" && activeTab !== providerKey) {
        continue;
      }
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
        });
      }
    }
    return list;
  }, [providers, activeTab, search]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 dark:bg-muted/80",
          open && "border-ring bg-accent",
        )}
      >
        <ProviderIcon provider={value.provider} className="h-3.5 w-3.5" />
        <span className="max-w-[160px] truncate">{currentModelLabel}</span>
        <span className="text-muted-foreground">{formatThinkingLevel(value.thinkingLevel)}</span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      </button>

      {open ? (
        <div
          aria-label="Choose model and thinking level"
          className="absolute top-full right-0 z-50 mt-1.5 flex w-[460px] max-w-[92vw] overflow-hidden rounded-xl border border-border bg-popover shadow-2xl"
        >
          {/* Leftmost provider icon rail */}
          <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border bg-card/70 py-2">
            <button
              type="button"
              aria-label="Favorite models"
              onClick={() => setActiveTab("favorites")}
              className={cn(
                "relative flex h-8 w-full cursor-pointer items-center justify-center transition-colors",
                activeTab === "favorites"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Star
                className={cn("h-4 w-4", activeTab === "favorites" && "fill-current")}
                aria-hidden="true"
              />
              {activeTab === "favorites" ? (
                <span className="absolute top-1.5 right-0 bottom-1.5 w-0.5 rounded-full bg-primary" />
              ) : null}
            </button>

            <div className="my-1 h-px w-6 bg-border" />

            {PROVIDER_ORDER.map((providerKey) => {
              const selected = activeTab === providerKey;
              return (
                <button
                  key={providerKey}
                  type="button"
                  aria-label={`Filter ${providerKey} models`}
                  onClick={() => setActiveTab(providerKey)}
                  className={cn(
                    "relative flex h-8 w-full cursor-pointer items-center justify-center transition-opacity",
                    selected ? "opacity-100" : "opacity-55 hover:opacity-90",
                  )}
                >
                  <ProviderIcon provider={providerKey} className="h-4 w-4" />
                  {selected ? (
                    <span className="absolute top-1.5 right-0 bottom-1.5 w-0.5 rounded-full bg-primary" />
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Middle model search & list */}
          <div className="flex min-w-0 flex-1 flex-col border-r border-border">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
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

            <ul className="max-h-64 flex-1 overflow-y-auto p-1">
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
                          "group flex items-center justify-between gap-2 rounded-md px-2 py-1.5 transition-colors",
                          isSelected ? "bg-accent text-foreground" : "hover:bg-accent/60",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onChange({
                              provider: item.provider,
                              model: item.id,
                              thinkingLevel: value.thinkingLevel,
                            })
                          }
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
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
          <div className="flex w-40 shrink-0 flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-2xs">
              <span className="font-medium text-muted-foreground">Thinking Level</span>
              <span className="truncate text-muted-foreground/80">{currentModelLabel}</span>
            </div>
            <ul className="space-y-0.5 p-1">
              {THINKING_LEVELS.map((level) => {
                const isSelected = value.thinkingLevel === level.value;
                return (
                  <li key={level.value}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange({
                          provider: value.provider,
                          model: value.model,
                          thinkingLevel: level.value,
                        });
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors",
                        isSelected
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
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
