import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchBrowserApplyRun, queryKeys, startBrowserApply, stopBrowserApply } from "@/lib/api";
import { cn } from "@/lib/cn";
import { desktopBrowser } from "@/lib/desktop";
import type {
  BrowserAgentRun,
  BrowserApplyRunResponse,
  BrowserBounds,
  BrowserViewState,
  DesktopBrowserBridge,
} from "@nightswatch/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Loader2,
  RotateCw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

/** Anything that must paint above the page. The Settings modal is a bare open `<dialog>`. */
const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper], dialog[open]';

const SNAPSHOT_TIMEOUT_MS = 200;
/** Frames the slot must hold still before the native view returns, so it never trails a section slide. */
const SETTLED_FRAMES = 3;

type PaneAction = "autofill" | "submit" | "agent";

interface EmbeddedBrowserPaneProps {
  applicationId: string;
  postingUrl: string;
  /** False while another section or layout surface covers the pane. */
  active: boolean;
  readOnly: boolean;
  onClose: () => void;
  className?: string;
}

function measure(slot: HTMLElement): BrowserBounds {
  const rect = slot.getBoundingClientRect();
  // The slot can run past a short window, which would leave the end of the page unreachable.
  const bottom = Math.min(rect.bottom, window.innerHeight);
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.max(0, Math.round(bottom - rect.top)),
  };
}

function sameBounds(a: BrowserBounds | null, b: BrowserBounds): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function toWebUrl(text: string): string | null {
  const trimmed = text.trim();
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return URL.canParse(candidate) ? new URL(candidate).href : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The browser did not respond.";
}

function captureSnapshot(browser: DesktopBrowserBridge, applicationId: string) {
  return Promise.race([
    browser.captureSnapshot(applicationId).catch(() => null),
    new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), SNAPSHOT_TIMEOUT_MS);
    }),
  ]);
}

function useOverlayOpen(): boolean {
  const [open, setOpen] = useState(() => document.querySelector(OVERLAY_SELECTOR) !== null);
  useEffect(() => {
    const check = () => setOpen(document.querySelector(OVERLAY_SELECTOR) !== null);
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "role"],
    });
    check();
    return () => observer.disconnect();
  }, []);
  return open;
}

export function EmbeddedBrowserPane(props: EmbeddedBrowserPaneProps) {
  const browser = desktopBrowser();
  return browser ? <BrowserPane key={props.applicationId} browser={browser} {...props} /> : null;
}

function BrowserPane({
  browser,
  applicationId,
  postingUrl,
  active,
  readOnly,
  onClose,
  className,
}: EmbeddedBrowserPaneProps & { browser: DesktopBrowserBridge }) {
  const [state, setState] = useState<BrowserViewState | null>(null);
  const [ready, setReady] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PaneAction | null>(null);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);

  const queryClient = useQueryClient();
  const agentQueryKey = queryKeys.browserApply(applicationId);
  // Live steps arrive over SSE, which writes to this same cache entry.
  const agentRun =
    useQuery({
      queryKey: agentQueryKey,
      queryFn: () => fetchBrowserApplyRun(applicationId),
    }).data?.run ?? null;
  const agentRunning = agentRun?.status === "running";

  const viewportRef = useRef<HTMLDivElement>(null);
  const sentBoundsRef = useRef<BrowserBounds | null>(null);
  const shownRef = useRef(false);
  const occluded = useOverlayOpen() || !active;

  const syncBounds = useCallback(() => {
    if (!viewportRef.current) return;
    const bounds = measure(viewportRef.current);
    if (sameBounds(sentBoundsRef.current, bounds)) return;
    sentBoundsRef.current = bounds;
    browser.setBounds(applicationId, bounds);
  }, [browser, applicationId]);

  // Attach to the application's page, keeping one that is already loaded and possibly filled.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a refreshed posting URL must not reload the page.
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = browser.onState((next) => {
      if (next.applicationId === applicationId) setState(next);
    });
    const attach = async () => {
      try {
        const existing = await browser.getState(applicationId);
        if (cancelled || !viewportRef.current) return;
        const opened =
          existing ??
          (await browser.open({
            applicationId,
            url: postingUrl,
            bounds: measure(viewportRef.current),
          }));
        if (cancelled) {
          browser.setVisible(applicationId, false);
          return;
        }
        setState(opened);
        setReady(true);
      } catch (error) {
        if (!cancelled) setActionError(errorMessage(error));
      }
    };
    void attach();
    return () => {
      cancelled = true;
      shownRef.current = false;
      unsubscribe();
      browser.setVisible(applicationId, false);
    };
  }, [browser, applicationId]);

  useEffect(() => {
    const slot = viewportRef.current;
    if (!ready || !active || !slot) return;
    const observer = new ResizeObserver(syncBounds);
    observer.observe(slot);
    window.addEventListener("resize", syncBounds);
    window.addEventListener("scroll", syncBounds, true);
    window.addEventListener("transitionend", syncBounds);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncBounds);
      window.removeEventListener("scroll", syncBounds, true);
      window.removeEventListener("transitionend", syncBounds);
    };
  }, [ready, active, syncBounds]);

  // The native view paints above the DOM, so swap in a still image whenever something covers it.
  useEffect(() => {
    if (!ready) return;
    if (occluded) {
      if (!shownRef.current) {
        browser.setVisible(applicationId, false);
        return;
      }
      let cancelled = false;
      void captureSnapshot(browser, applicationId).then((image) => {
        if (cancelled) return;
        setSnapshot(image);
        shownRef.current = false;
        browser.setVisible(applicationId, false);
      });
      return () => {
        cancelled = true;
      };
    }

    let frame = 0;
    let stillFrames = 0;
    let previous: BrowserBounds | null = null;
    const showOnceSettled = () => {
      if (!viewportRef.current) return;
      const bounds = measure(viewportRef.current);
      stillFrames = sameBounds(previous, bounds) ? stillFrames + 1 : 0;
      previous = bounds;
      if (stillFrames < SETTLED_FRAMES) {
        frame = window.requestAnimationFrame(showOnceSettled);
        return;
      }
      syncBounds();
      shownRef.current = true;
      browser.setVisible(applicationId, true);
    };
    showOnceSettled();
    return () => window.cancelAnimationFrame(frame);
  }, [ready, occluded, browser, applicationId, syncBounds]);

  const runAction = async (action: PaneAction, run: () => Promise<void>) => {
    setActionError(null);
    setPendingAction(action);
    try {
      await run();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setPendingAction(null);
    }
  };

  const runAgentAction = (request: (id: string) => Promise<BrowserApplyRunResponse>) =>
    runAction("agent", async () => {
      await queryClient.cancelQueries({ queryKey: agentQueryKey });
      const response = await request(applicationId);
      queryClient.setQueryData<BrowserApplyRunResponse>(agentQueryKey, (cached) =>
        // An SSE update can overtake this response, so never step back to an older run state.
        cached?.run &&
        response.run &&
        Date.parse(cached.run.updatedAt) >= Date.parse(response.run.updatedAt)
          ? cached
          : response,
      );
    });

  const navigateToDraft = () => {
    const target = toWebUrl(urlDraft ?? currentUrl);
    if (!target) {
      setActionError("Enter a valid web address.");
      return;
    }
    setActionError(null);
    setUrlDraft(null);
    // Load failures arrive as `state.error`. A rejection also covers redirects that aborted this load.
    void browser.navigate(applicationId, target).catch(() => undefined);
  };

  const handleClose = () => {
    browser.setVisible(applicationId, false);
    void browser.close(applicationId).catch(() => undefined);
    onClose();
  };

  const currentUrl = state?.url || postingUrl;
  const filling =
    pendingAction === "autofill" || state?.phase === "autofilling" || state?.phase === "drafting";
  const submitted = readOnly || state?.confirmed === true || state?.phase === "submitted";

  return (
    <section
      aria-label="Embedded browser"
      className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden bg-background", className)}
    >
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border bg-background px-2">
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back"
            disabled={!ready || !state?.canGoBack}
            onClick={() => browser.goBack(applicationId)}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Forward"
            disabled={!ready || !state?.canGoForward}
            onClick={() => browser.goForward(applicationId)}
          >
            <ArrowRight aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Reload"
            disabled={!ready}
            onClick={() => browser.reload(applicationId)}
          >
            <RotateCw
              className={cn(state?.loading && "animate-spin motion-reduce:animate-none")}
              aria-hidden="true"
            />
          </Button>
        </div>

        <Input
          variant="muted"
          size="sm"
          className="min-w-0 flex-1"
          aria-label="Page address"
          spellCheck={false}
          autoComplete="off"
          disabled={!ready}
          value={urlDraft ?? currentUrl}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setUrlDraft(event.target.value)}
          onBlur={() => setUrlDraft(null)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              navigateToDraft();
            } else if (event.key === "Escape") {
              setUrlDraft(null);
            }
          }}
        />

        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            aria-busy={filling}
            disabled={!ready || filling || submitted || agentRunning || pendingAction !== null}
            onClick={() =>
              void runAction("autofill", async () =>
                setState(await browser.autofill(applicationId)),
              )
            }
          >
            {filling ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : null}
            Autofill
            {state && state.totalCount > 0 ? (
              <span className="tabular-nums opacity-70">
                {state.filledCount}/{state.totalCount}
              </span>
            ) : null}
          </Button>
          {agentRunning ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={pendingAction === "agent"}
              onClick={() => void runAgentAction(stopBrowserApply)}
            >
              <span
                className="h-1.5 w-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none"
                aria-hidden="true"
              />
              <Square aria-hidden="true" />
              Stop
            </Button>
          ) : submitted ? null : (
            <Button
              variant="ghost"
              size="sm"
              title="Apply with Agent"
              disabled={!ready || filling || pendingAction !== null}
              onClick={() => void runAgentAction((id) => startBrowserApply(id))}
            >
              <Sparkles aria-hidden="true" />
              Agent
            </Button>
          )}
          {submitted ? (
            <Badge variant="matched">Submitted</Badge>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              disabled={!ready || filling || pendingAction !== null}
              onClick={() =>
                void runAction("submit", async () =>
                  setState(await browser.markSubmitted(applicationId)),
                )
              }
            >
              Mark submitted
            </Button>
          )}
          <a
            href={currentUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="Open in default browser"
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          >
            <ExternalLink aria-hidden="true" />
          </a>
          <Button variant="ghost" size="icon-sm" aria-label="Close browser" onClick={handleClose}>
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>

      <BrowserNotice state={state} agentRun={agentRun} actionError={actionError} />

      <div ref={viewportRef} className="relative min-h-[520px] flex-1 bg-background">
        {snapshot ? (
          <img
            src={snapshot}
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-top-left"
          />
        ) : null}
      </div>
    </section>
  );
}

function BrowserNotice({
  state,
  agentRun,
  actionError,
}: {
  state: BrowserViewState | null;
  agentRun: BrowserAgentRun | null;
  actionError: string | null;
}) {
  const error = actionError ?? state?.error;
  if (error) return <ErrorStrip text={error} />;
  if (agentRun?.status === "running") {
    const step = `Agent · step ${agentRun.stepCount}/${agentRun.maxSteps}`;
    return (
      <NoticeStrip
        className="tabular-nums text-muted-foreground"
        text={agentRun.lastAction ? `${step} · ${agentRun.lastAction}` : step}
      />
    );
  }
  if (state?.blocker) return <WarningStrip text={state.blocker.detail} />;
  if (state?.phase === "drafting") {
    const count = state.pendingDraftCount;
    return (
      <NoticeStrip
        className="text-muted-foreground"
        text={count > 0 ? `Drafting ${count} ${count === 1 ? "answer" : "answers"}…` : "Drafting…"}
      />
    );
  }
  // A finished run is history, so it yields to anything the page reports now.
  if (agentRun?.status === "paused" && agentRun.pauseReason) {
    return <WarningStrip text={agentRun.pauseReason.detail} />;
  }
  if (agentRun?.status === "failed" && agentRun.error) return <ErrorStrip text={agentRun.error} />;
  if (agentRun?.status === "completed" && agentRun.summary) {
    return <NoticeStrip className="text-muted-foreground" text={agentRun.summary} />;
  }
  return null;
}

function ErrorStrip({ text }: { text: string }) {
  return (
    <NoticeStrip urgent className="text-error-foreground" text={text}>
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </NoticeStrip>
  );
}

function WarningStrip({ text }: { text: string }) {
  return (
    <NoticeStrip className="text-warning-foreground" text={text}>
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </NoticeStrip>
  );
}

function NoticeStrip({
  urgent = false,
  text,
  className,
  children,
}: {
  urgent?: boolean;
  text: string;
  className: string;
  children?: ReactNode;
}) {
  const Strip = urgent ? "div" : "output";
  return (
    <Strip
      role={urgent ? "alert" : undefined}
      title={text}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 border-b border-border px-3 text-xs",
        className,
      )}
    >
      {children}
      <span className="truncate">{text}</span>
    </Strip>
  );
}
