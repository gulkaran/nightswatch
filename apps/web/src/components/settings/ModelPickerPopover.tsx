import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { CliProvider, ProviderHealth, ThinkingLevel } from "@nightswatch/shared";
import { ChevronDown, Search, Star } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const THINKING_LEVELS: readonly ThinkingLevel[] = ["low", "medium", "high", "extra"];

const PROVIDER_ORDER: readonly CliProvider[] = ["claude", "agy", "codex"];

const PICKER_WIDTH = 310;
const PICKER_MAX_HEIGHT = 420;
const PICKER_GAP = 6;
const VIEWPORT_MARGIN = 8;

type PickerTab = "favorites" | CliProvider;

export function isProviderSelectable(entry: ProviderHealth | undefined): boolean {
  return Boolean(entry?.enabled && entry.installed && entry.authenticated);
}

export function resolveInitialPickerTab(
  providers: readonly ProviderHealth[],
  currentProvider: CliProvider,
): PickerTab {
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
  const name = PROVIDER_LABELS[provider];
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

/** The requested level when the model offers it, else medium, else the model's first level. */
export function supportedThinkingLevel(
  levels: readonly ThinkingLevel[] | undefined,
  requested: ThinkingLevel,
): ThinkingLevel {
  if (!levels || levels.length === 0 || levels.includes(requested)) {
    return requested;
  }
  return levels.includes("medium") ? "medium" : (levels[0] ?? requested);
}

export interface ModelPickerValue {
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
}

interface PickerPosition {
  top?: number;
  bottom?: number;
  right: number;
  maxHeight: number;
}

/** Hangs the picker off the trigger's right edge, on the preferred side unless only the other fits. */
export function pickerPosition(
  trigger: { top: number; bottom: number; right: number },
  viewport: { width: number; height: number },
  placement: "above" | "below",
): PickerPosition {
  const above = trigger.top - PICKER_GAP - VIEWPORT_MARGIN;
  const below = viewport.height - trigger.bottom - PICKER_GAP - VIEWPORT_MARGIN;
  const preferred = placement === "above" ? above : below;
  const other = placement === "above" ? below : above;
  const flip = preferred < PICKER_MAX_HEIGHT && other > preferred;
  const opensAbove = (placement === "above") !== flip;

  const widestRight = viewport.width - VIEWPORT_MARGIN - PICKER_WIDTH;
  const right = Math.max(VIEWPORT_MARGIN, Math.min(viewport.width - trigger.right, widestRight));
  const maxHeight = Math.min(PICKER_MAX_HEIGHT, flip ? other : preferred);
  return opensAbove
    ? { bottom: viewport.height - trigger.top + PICKER_GAP, right, maxHeight }
    : { top: trigger.bottom + PICKER_GAP, right, maxHeight };
}

const SEGMENT_TRACK_CLASS = "rounded-xl bg-muted/80 p-1 dark:bg-white/[0.06]";

function segmentClass(selected: boolean, disabled: boolean): string {
  return cn(
    "flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    disabled
      ? "cursor-not-allowed text-muted-foreground opacity-35"
      : selected
        ? "cursor-pointer bg-background text-foreground shadow-sm ring-1 ring-foreground/[0.06] dark:bg-white/[0.14] dark:ring-white/10"
        : "cursor-pointer text-muted-foreground hover:text-foreground",
  );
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
  /** Preferred side of the trigger. The picker takes the other side when this one is too short. */
  placement?: "above" | "below";
  ariaLabel: string;
  /** Hide the thinking level for runs that use the model's default effort. */
  showThinkingLevel?: boolean;
  onChange: (next: ModelPickerValue) => void;
  onToggleFavorite?: (provider: CliProvider, modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<PickerPosition | null>(null);
  const [activeTab, setActiveTab] = useState<PickerTab>(() =>
    resolveInitialPickerTab(providers, value.provider),
  );
  const [search, setSearch] = useState("");
  const [lastStarred, setLastStarred] = useState<{ key: string; count: number }>();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const providerByKey = useMemo(
    () => new Map<CliProvider, ProviderHealth>(providers.map((p) => [p.provider, p])),
    [providers],
  );

  // The top layer keeps the picker out of every scroll container, card and dialog around it,
  // while its DOM parent stays put so "click outside" checks further up still count it as inside.
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!open || !trigger) {
      return;
    }
    const place = () => {
      setPosition(
        pickerPosition(
          trigger.getBoundingClientRect(),
          { width: window.innerWidth, height: window.innerHeight },
          placement,
        ),
      );
    };
    popoverRef.current?.showPopover?.();
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, placement]);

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
        triggerRef.current?.focus();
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

  const currentProvider = providerByKey.get(value.provider);
  const currentModel = currentProvider?.models.find((model) => model.id === value.model);
  const currentModelLabel = formatShortModelLabel(currentModel?.label ?? value.model);
  const supportedLevels = currentModel?.thinkingLevels ?? [];
  const availableThinkingLevels =
    supportedLevels.length > 0
      ? THINKING_LEVELS.filter((level) => supportedLevels.includes(level))
      : THINKING_LEVELS;

  const displayedModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    return PROVIDER_ORDER.flatMap((provider) => {
      const entry = providerByKey.get(provider);
      if (!entry || (activeTab !== "favorites" && activeTab !== provider)) {
        return [];
      }
      const unavailableReason = isProviderSelectable(entry)
        ? null
        : getProviderUnavailableReason(provider, entry);
      return entry.models
        .filter(
          (model) =>
            (activeTab !== "favorites" || model.favorite) &&
            (model.label.toLowerCase().includes(query) || model.id.toLowerCase().includes(query)),
        )
        .map((model) => ({
          ...model,
          key: `${provider}:${model.id}`,
          provider,
          shortLabel: formatShortModelLabel(model.label),
          unavailableReason,
        }));
    });
  }, [providerByKey, activeTab, search]);

  const handleToggleOpen = () => {
    if (!open) {
      setActiveTab(resolveInitialPickerTab(providers, value.provider));
      setSearch("");
      setLastStarred(undefined);
    }
    setOpen(!open);
  };

  const emptyMessage =
    activeTab === "favorites" && search.trim().length === 0
      ? onToggleFavorite
        ? "Star a model to keep it here."
        : "No starred models yet."
      : "No matching models.";

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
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
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          ref={popoverRef}
          popover="manual"
          // biome-ignore lint/a11y/useSemanticElements: a native <dialog> tracks its own open state, which the popover attribute already owns here.
          role="dialog"
          aria-label="Choose model and thinking level"
          style={position ?? undefined}
          className={cn(
            "fixed inset-auto z-50 m-0 flex w-[310px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl border border-input bg-popover p-2 text-popover-foreground shadow-2xl transition-[opacity,scale] duration-150 ease-out starting:scale-[0.96] starting:opacity-0 motion-reduce:transition-none",
            position?.bottom === undefined ? "origin-top-right" : "origin-bottom-right",
          )}
        >
          <fieldset
            aria-label="Show models from"
            className={cn(
              "grid shrink-0 grid-cols-[1.7fr_1fr_1fr_1fr] gap-0.5",
              SEGMENT_TRACK_CLASS,
            )}
          >
            <button
              type="button"
              aria-pressed={activeTab === "favorites"}
              onClick={() => setActiveTab("favorites")}
              className={segmentClass(activeTab === "favorites", false)}
            >
              <Star className="h-3.5 w-3.5" aria-hidden="true" />
              Starred
            </button>
            {PROVIDER_ORDER.map((provider) => {
              const entry = providerByKey.get(provider);
              const selectable = isProviderSelectable(entry);
              return (
                <button
                  key={provider}
                  type="button"
                  aria-label={`${PROVIDER_LABELS[provider]} models`}
                  aria-pressed={activeTab === provider}
                  title={
                    selectable
                      ? PROVIDER_LABELS[provider]
                      : getProviderUnavailableReason(provider, entry)
                  }
                  disabled={!selectable}
                  onClick={() => setActiveTab(provider)}
                  className={segmentClass(activeTab === provider, !selectable)}
                >
                  <ProviderIcon provider={provider} className="h-4 w-4" />
                </button>
              );
            })}
          </fieldset>

          <Input
            ref={searchRef}
            type="text"
            variant="subtle"
            className="mt-2 shrink-0"
            startIcon={<Search />}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search models..."
            aria-label="Search models"
          />

          <ul className="mt-1.5 min-h-24 flex-1 space-y-0.5 overflow-y-auto">
            {displayedModels.length === 0 ? (
              <li className="px-3 py-8 text-center text-xs text-muted-foreground">
                {emptyMessage}
              </li>
            ) : null}
            {displayedModels.map((item) => {
              const selected = value.provider === item.provider && value.model === item.id;
              const selectable = item.unavailableReason === null;
              return (
                <li
                  key={item.key}
                  className={cn(
                    "group flex items-center rounded-xl transition-colors",
                    !selectable
                      ? "opacity-45"
                      : selected
                        ? "bg-foreground/[0.07]"
                        : "hover:bg-foreground/[0.04]",
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    disabled={!selectable}
                    title={item.unavailableReason ?? undefined}
                    onClick={() => {
                      onChange({
                        provider: item.provider,
                        model: item.id,
                        thinkingLevel: supportedThinkingLevel(
                          item.thinkingLevels,
                          value.thinkingLevel,
                        ),
                      });
                      if (!showThinkingLevel) {
                        setOpen(false);
                      }
                    }}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selectable ? "cursor-pointer" : "cursor-not-allowed",
                    )}
                  >
                    <ProviderIcon provider={item.provider} className="h-4 w-4" />
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {item.shortLabel}
                    </span>
                  </button>
                  {onToggleFavorite ? (
                    <button
                      type="button"
                      aria-label={
                        item.favorite ? `Unstar ${item.shortLabel}` : `Star ${item.shortLabel}`
                      }
                      onClick={() => {
                        setLastStarred((prev) => ({
                          key: item.key,
                          count: (prev?.count ?? 0) + 1,
                        }));
                        onToggleFavorite(item.provider, item.id);
                      }}
                      className={cn(
                        "mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-opacity hover:text-amber-400 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        !item.favorite &&
                          "opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100",
                      )}
                    >
                      <Star
                        key={lastStarred?.key === item.key ? lastStarred.count : 0}
                        className={cn(
                          "h-4 w-4",
                          item.favorite && "fill-amber-400 text-amber-400",
                          lastStarred?.key === item.key && "star-pop",
                        )}
                        aria-hidden="true"
                      />
                    </button>
                  ) : item.favorite ? (
                    <Star
                      className="mr-3 h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400"
                      aria-label="Starred"
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>

          {showThinkingLevel ? (
            <div className="mt-2 shrink-0 border-t border-dashed border-border pt-2">
              <fieldset
                aria-label="Thinking level"
                className={cn("grid auto-cols-fr grid-flow-col gap-0.5", SEGMENT_TRACK_CLASS)}
              >
                {availableThinkingLevels.map((level) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={value.thinkingLevel === level}
                    disabled={!isProviderSelectable(currentProvider)}
                    onClick={() => onChange({ ...value, thinkingLevel: level })}
                    className={segmentClass(
                      value.thinkingLevel === level,
                      !isProviderSelectable(currentProvider),
                    )}
                  >
                    {formatThinkingLevel(level)}
                  </button>
                ))}
              </fieldset>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
