import { cn } from "@/lib/cn";
import { ArrowUp, Link2, Loader2 } from "lucide-react";
import type { FormEvent } from "react";

export function JobUrlComposer({
  jobUrlInput,
  onJobUrlChange,
  onSubmit,
  isIngesting,
  ingestError,
}: {
  jobUrlInput: string;
  onJobUrlChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  isIngesting: boolean;
  ingestError: string | null;
}) {
  const hasUrl = jobUrlInput.trim().length > 0;

  return (
    <section aria-label="Paste job URL" className="mx-auto w-full max-w-2xl">
      <div className="context-glass overflow-hidden rounded-full transition-colors has-[input:focus]:border-primary/45">
        <form onSubmit={onSubmit} className="flex items-center gap-2.5 py-2 pr-2 pl-4">
          <Link2 className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
          <input
            type="url"
            value={jobUrlInput}
            onChange={(event) => onJobUrlChange(event.target.value)}
            placeholder="Paste a job URL..."
            aria-label="Paste job URL"
            className="w-full min-w-0 bg-transparent py-1 text-[14px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Paste Job URL"
            disabled={isIngesting || !hasUrl}
            className={cn(
              "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-all duration-100 ease-out active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none",
              hasUrl
                ? "bg-primary text-primary-foreground hover:bg-primary/90"
                : "border border-border bg-secondary text-muted-foreground opacity-55",
            )}
          >
            {isIngesting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </form>
      </div>

      {ingestError ? (
        <p role="alert" className="mt-2 px-3 text-xs text-error-foreground">
          {ingestError}
        </p>
      ) : null}
    </section>
  );
}
