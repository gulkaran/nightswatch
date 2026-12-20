import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { type ReactNode, createContext, useContext } from "react";

/** The outlined, unfilled card every sidebar page draws its groups in. */
export const SETTINGS_CARD_CLASS = "rounded-xl border border-border p-4 sm:p-5";

/** An outlined, unfilled panel that sets one group of settings apart from its neighbors. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(SETTINGS_CARD_CLASS, className)}>{children}</div>;
}

const SectionCardsContext = createContext(false);

/** Draws every {@link SettingsSection} inside as an outlined card, as on the sidebar settings pages. */
export function SettingsSectionCards({ children }: { children: ReactNode }) {
  return <SectionCardsContext.Provider value={true}>{children}</SectionCardsContext.Provider>;
}

/**
 * A titled group of settings. Inside {@link SettingsSectionCards} it sits in an outlined
 * card; elsewhere, such as the Settings modal, space and the heading separate groups.
 */
export function SettingsSection({
  title,
  icon,
  status,
  action,
  children,
  className,
  id,
}: {
  title: string;
  icon?: ReactNode;
  /** A status badge shown beside the title, away from the action controls. */
  status?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const card = useContext(SectionCardsContext);
  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      className={cn("space-y-3 outline-none", card && SETTINGS_CARD_CLASS, className)}
    >
      <div className="flex min-h-7 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {icon}
            {title}
          </h2>
          {status}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-1">{action}</div> : null}
      </div>
      <div className="flex flex-col gap-1">{children}</div>
    </section>
  );
}

/** One setting: its label on the left and its control on the right. */
export function SettingsRow({
  label,
  children,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-9 flex-col gap-2 py-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4",
        className,
      )}
    >
      <div className="min-w-0 flex-1 text-[13px] text-foreground">{label}</div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** A label stacked over its field, as on the Application Answers page. */
export function SettingsField({
  label,
  icon,
  htmlFor,
  children,
  className,
}: {
  label: string;
  icon?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label
        htmlFor={htmlFor}
        className="flex items-center gap-1.5 text-[13px] font-medium text-foreground"
      >
        {icon}
        {label}
      </label>
      {children}
    </div>
  );
}

/** Two-column grid of {@link SettingsField}s that collapses to one column on phones. */
export function SettingsFieldGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-x-6 gap-y-4 py-1 sm:grid-cols-2">{children}</div>;
}

export function SettingsToggle({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
        checked ? "bg-primary" : "bg-muted-foreground/25",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform",
          checked ? "translate-x-4.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function SettingsSelect({
  value,
  onChange,
  options,
  ariaLabel,
  disabled = false,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        variant="subtle"
        size="sm"
        aria-label={ariaLabel}
        className={cn("h-8 min-w-[140px]", className)}
      >
        <SelectValue placeholder="Select..." />
      </SelectTrigger>
      <SelectContent align="end">
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
