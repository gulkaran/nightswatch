import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { DaemonState } from "@nightswatch/shared";
import { ArrowUp, Link2, Loader2, Pause, Play, Radar } from "lucide-react";
import type { FormEvent } from "react";

export function JobUrlComposer({
  jobUrlInput,
  onJobUrlChange,
  onSubmit,
  isIngesting,
  ingestError,
  daemonState,
  isUpdatingDaemon,
  daemonError,
  onToggleDaemon,
  onScanNow,
  isScanning,
}: {
  jobUrlInput: string;
  onJobUrlChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  isIngesting: boolean;
  ingestError: string | null;
  daemonState: DaemonState;
  isUpdatingDaemon: boolean;
  daemonError: string | null;
  onToggleDaemon: () => void;
  onScanNow: () => void;
  isScanning: boolean;
}) {
  const isPaused = daemonState === "paused";
  const hasUrl = jobUrlInput.trim().length > 0;

  return (
    <section aria-label="Paste job URL" className="mx-auto w-full max-w-2xl">
      <div className="context-glass overflow-hidden rounded-2xl transition-colors has-[input:focus]:border-primary/45">
        <form onSubmit={onSubmit} className="px-4 pt-3.5 pb-3">
          <div className="flex items-center gap-2">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
            <input
              type="url"
              value={jobUrlInput}
              onChange={(event) => onJobUrlChange(event.target.value)}
              placeholder="Paste a job URL..."
              aria-label="Paste job URL"
              className="w-full min-w-0 bg-transparent py-1.5 text-[14px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                aria-label="Scan now"
                disabled={isScanning}
                onClick={onScanNow}
              >
                <Radar
                  className={cn("h-3.5 w-3.5", isScanning && "animate-spin")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{isScanning ? "Scanning..." : "Scan"}</span>
              </Button>

              <Button
                variant={isPaused ? "secondary" : "ghost"}
                size="sm"
                aria-label={isPaused ? "Resume daemon" : "Pause daemon"}
                disabled={isUpdatingDaemon}
                onClick={onToggleDaemon}
              >
                {isPaused ? (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Pause</span>
                  </>
                )}
              </Button>

              <button
                type="submit"
                aria-label="Paste Job URL"
                disabled={isIngesting || !hasUrl}
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-all duration-100 ease-out active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none",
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
            </div>
          </div>
        </form>
      </div>

      {ingestError ? (
        <p role="alert" className="mt-2 px-1 text-xs text-error-foreground">
          {ingestError}
        </p>
      ) : null}
      {daemonError ? (
        <p role="alert" className="mt-2 px-1 text-xs text-error-foreground">
          {daemonError}
        </p>
      ) : null}
    </section>
  );
}
