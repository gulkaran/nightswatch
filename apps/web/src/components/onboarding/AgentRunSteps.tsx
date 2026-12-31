import { cn } from "@/lib/cn";
import type { OnboardingAgentRun } from "@nightswatch/shared";
import { useEffect, useState } from "react";

export function useAgentElapsedMs(run: OnboardingAgentRun, isWorking: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isWorking) {
      return;
    }
    setNowMs(Date.now());
    const interval = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [isWorking]);

  const started = Date.parse(run.startedAt);
  return isWorking && !Number.isNaN(started)
    ? Math.max(run.durationMs, nowMs - started)
    : run.durationMs;
}

export function agentProgressLabel(run: OnboardingAgentRun): string | null {
  if (run.status === "succeeded") return run.doneLabel;
  if (run.status === "failed") return "Needs retry";
  if (run.totalSteps && run.stepNumber > 0) {
    return `Step ${Math.min(run.stepNumber, run.totalSteps)} of ${run.totalSteps}`;
  }
  return run.currentStepLabel;
}

/** The timeline of steps an agent has taken. A finished run's last step connects to the row below. */
export function AgentRunSteps({ run }: { run: OnboardingAgentRun }) {
  return (
    <>
      {run.steps.map((step, index) => {
        const isLastStep = index === run.steps.length - 1;
        const hasTerminalRow = run.status === "succeeded" || run.status === "failed";
        const showConnector = !isLastStep || hasTerminalRow;

        return (
          <div key={step.id} className="thinking-step-enter flex items-stretch gap-3">
            <div className="flex w-5 shrink-0 flex-col items-center">
              <div className="flex h-5 w-5 items-center justify-center">
                {step.status === "running" ? (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-[2px] bg-info shadow-[0_0_8px_var(--info)] animate-pulse"
                  />
                ) : step.status === "failed" ? (
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-error" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60"
                  />
                )}
              </div>
              {showConnector ? (
                <span className="my-0.5 w-px flex-1 bg-border" aria-hidden="true" />
              ) : null}
            </div>
            <div className="min-w-0 flex-1 pb-2.5">
              <div
                className={cn(
                  "text-[13px] leading-5",
                  step.status === "running"
                    ? "thinking-shimmer font-medium"
                    : step.status === "failed"
                      ? "text-error-foreground"
                      : "text-muted-foreground",
                )}
              >
                {step.label}
              </div>
              {step.detail && step.status === "failed" ? (
                <p className="mt-0.5 text-xs text-error-foreground/85">{step.detail}</p>
              ) : null}
            </div>
          </div>
        );
      })}
    </>
  );
}
