import { cn } from "@/lib/cn";
import type { ActiveApplicationSection } from "@/routes/ApplicationLayout";

const TOC_ITEMS: ReadonlyArray<{ id: ActiveApplicationSection; label: string }> = [
  { id: "job_posting", label: "Job Posting" },
  { id: "resume", label: "Resume" },
  { id: "answers", label: "Answers" },
];

export function LeftSectionToc({
  activeSection,
  onSelectSection,
}: {
  activeSection: ActiveApplicationSection;
  onSelectSection: (section: ActiveApplicationSection) => void;
}) {
  return (
    <nav
      aria-label="Application sections"
      className="group/toc pointer-events-auto absolute top-1/2 left-3 z-20 hidden -translate-y-1/2 sm:flex sm:items-center"
    >
      {/* Minimal T3 Code-style left-edge tick bars */}
      <div className="flex flex-col gap-1.5 py-2 pr-2">
        {TOC_ITEMS.map((item) => {
          const isActive = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-current={isActive ? "step" : undefined}
              onClick={() => onSelectSection(item.id)}
              className="flex h-2.5 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className={cn(
                  "block rounded-full transition-all duration-150 ease-out",
                  isActive
                    ? "h-[2.5px] w-5 bg-foreground"
                    : "h-[2px] w-3 bg-muted-foreground/40 group-hover/toc:bg-muted-foreground/75",
                )}
              />
            </button>
          );
        })}
      </div>

      {/* Hover / focus-within glass label menu */}
      <div className="dropdown-glass pointer-events-none -ml-1 flex flex-col gap-0.5 rounded-xl p-1.5 opacity-0 shadow-lg transition-all duration-150 ease-out group-focus-within/toc:pointer-events-auto group-focus-within/toc:ml-1 group-focus-within/toc:opacity-100 group-hover/toc:pointer-events-auto group-hover/toc:ml-1 group-hover/toc:opacity-100">
        {TOC_ITEMS.map((item) => {
          const isActive = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              tabIndex={-1}
              onClick={() => onSelectSection(item.id)}
              className={cn(
                "flex cursor-pointer items-center whitespace-nowrap rounded-lg px-3 py-1.5 text-left text-xs transition-colors",
                isActive
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
