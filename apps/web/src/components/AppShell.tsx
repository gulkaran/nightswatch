import { LogoVersionContext } from "@/components/brand/CompanyAvatar";
import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { FindingsFilterContext } from "@/components/mission-control/FindingsFilterContext";
import { AppSidebar } from "@/components/sidebar/AppSidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ApiError,
  fetchMissionControl,
  fetchProvidersHealth,
  loginWithToken,
  queryKeys,
  useNightswatchEvents,
} from "@/lib/api";
import { desktopBrowser } from "@/lib/desktop";
import { EMPTY_FINDINGS_FILTER } from "@/lib/findings-filter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { KeyRound, Lock } from "lucide-react";
import { type FormEvent, Suspense, lazy, useCallback, useEffect, useState } from "react";

const OnboardingFlow = lazy(() =>
  import("@/components/OnboardingFlow").then((mod) => ({ default: mod.OnboardingFlow })),
);
const SettingsModal = lazy(() =>
  import("@/components/settings/SettingsModal").then((mod) => ({ default: mod.SettingsModal })),
);

function TokenLoginGate({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [token, setToken] = useState("");
  const loginMutation = useMutation({
    mutationFn: (value: string) => loginWithToken({ token: value }),
    onSuccess: () => {
      setToken("");
      onAuthenticated();
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      return;
    }
    loginMutation.mutate(trimmed);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <section
        aria-label="Instance authentication"
        className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm"
      >
        <div className="flex items-center gap-2.5">
          <NightswatchLogo className="h-6 w-6 text-foreground" />
          <h1 className="text-base font-semibold tracking-tight text-foreground">Nightswatch</h1>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
          Enter your instance access token to sign in. The token is stored in your server data
          directory as <code className="font-mono text-xs">instance.token</code>.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <Input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Instance access token"
            aria-label="Instance access token"
            autoComplete="current-password"
            startIcon={<KeyRound />}
          />
          {loginMutation.isError ? (
            <p role="alert" className="text-xs text-error-foreground">
              {loginMutation.error.message}
            </p>
          ) : null}
          <Button
            type="submit"
            className="w-full"
            disabled={loginMutation.isPending || token.trim().length === 0}
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            {loginMutation.isPending ? "Signing in..." : "Sign in"}
          </Button>
        </form>
      </section>
    </div>
  );
}

function AuthenticatedOnboarding({
  onCompleted,
}: {
  onCompleted: (updated: Awaited<ReturnType<typeof fetchMissionControl>>) => void;
}) {
  // Keep SSE connected during onboarding so background conversion & research agents stream live.
  useNightswatchEvents();
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <NightswatchLogo className="h-9 w-9 animate-pulse" />
        </div>
      }
    >
      <OnboardingFlow onCompleted={onCompleted} />
    </Suspense>
  );
}

function AuthenticatedShell({ logoVersion }: { logoVersion: string | undefined }) {
  const navigate = useNavigate();
  const router = useRouter();
  useEffect(
    () =>
      window.nightswatchDesktop?.onOpenApplication((id) => {
        setSettingsOpen(false);
        void navigate({ to: "/apps/$id", params: { id } });
      }),
    [navigate],
  );
  useEffect(
    () =>
      desktopBrowser()?.onDockRequest?.((id) => {
        setSettingsOpen(false);
        void navigate({ to: "/apps/$id/answers", params: { id }, search: { browser: 1 } });
      }),
    [navigate],
  );

  // Keeps the SSE stream open so live events invalidate cached queries app-wide.
  useNightswatchEvents();
  const queryClient = useQueryClient();
  const findingsFilter = useState(EMPTY_FINDINGS_FILTER);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMounted, setSettingsMounted] = useState(false);
  const openSettings = useCallback(() => {
    setSettingsMounted(true);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  useEffect(() => {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.providers,
      queryFn: () => fetchProvidersHealth(),
      staleTime: 60_000,
    });
  }, [queryClient]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        setSettingsMounted(true);
        setSettingsOpen((prev) => !prev);
        return;
      }
      const target = event.target as HTMLElement | null;
      const inEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;
      if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !inEditable) {
        if (event.key === "[") {
          event.preventDefault();
          router.history.back();
        } else if (event.key === "]") {
          event.preventDefault();
          router.history.forward();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [router]);

  return (
    <LogoVersionContext.Provider value={logoVersion}>
      <div className="flex min-h-screen bg-background text-foreground">
        <AppSidebar onOpenSettings={openSettings} />
        <main className="min-w-0 flex-1 overflow-x-hidden">
          <FindingsFilterContext.Provider value={findingsFilter}>
            <Outlet />
          </FindingsFilterContext.Provider>
        </main>
        {settingsMounted ? (
          <Suspense fallback={null}>
            <SettingsModal open={settingsOpen} onClose={closeSettings} />
          </Suspense>
        ) : null}
      </div>
    </LogoVersionContext.Provider>
  );
}

export function AppShell() {
  const queryClient = useQueryClient();

  const authCheckQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status === 401) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const isUnauthorized =
    authCheckQuery.isError &&
    authCheckQuery.error instanceof ApiError &&
    authCheckQuery.error.status === 401;

  if (isUnauthorized) {
    return (
      <TokenLoginGate
        onAuthenticated={() => {
          void queryClient.invalidateQueries();
        }}
      />
    );
  }

  if (authCheckQuery.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <NightswatchLogo className="h-9 w-9 animate-pulse" />
      </div>
    );
  }

  if (authCheckQuery.data && !authCheckQuery.data.onboarded) {
    return (
      <AuthenticatedOnboarding
        onCompleted={(updated) => {
          queryClient.setQueryData(queryKeys.missionControl, updated);
        }}
      />
    );
  }

  return <AuthenticatedShell logoVersion={authCheckQuery.data?.logoVersion} />;
}
