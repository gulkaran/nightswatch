import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { ExperienceLogisticsStep } from "@/components/onboarding/ExperienceLogisticsStep";
import { JobPreferencesStep } from "@/components/onboarding/JobPreferencesStep";
import {
  OnboardingProvidersStep,
  isConnected,
} from "@/components/onboarding/OnboardingProvidersStep";
import { PrepareProfileStep } from "@/components/onboarding/PrepareProfileStep";
import { ResumeStep } from "@/components/onboarding/ResumeStep";
import { StepAction } from "@/components/onboarding/StepAction";
import { SupportingDocsStep } from "@/components/onboarding/SupportingDocsStep";
import { resolveAgentModel } from "@/components/onboarding/agent-model";
import {
  type OnboardingAgentsPhase,
  onboardingAgentsPhase,
} from "@/components/onboarding/agents-phase";
import type { ProfileFormState } from "@/components/onboarding/types";
import type { ModelPickerValue } from "@/components/settings/ModelPickerPopover";
import { Button } from "@/components/ui/button";
import {
  completeOnboarding,
  deleteOnboardingResume,
  deleteSupportingDoc,
  fetchOnboardingAgents,
  fetchOnboardingState,
  logoutProvider,
  queryKeys,
  startOnboardingAgents,
  updateProviderPreference,
  uploadOnboardingResume,
  uploadSupportingDoc,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { DEFAULT_DEMOGRAPHICS } from "@/lib/eeo-options";
import {
  type CliProvider,
  DEFAULT_ONBOARDING_DISCOVERY,
  type MissionControlResponse,
  type OnboardingAgentKind,
  type OnboardingStateResponse,
  type ProviderHealth,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6;

const TOTAL_STEPS = 6;

interface StepCopy {
  title: string;
  subtitle: string;
}

const STEP_COPY: Record<OnboardingStep, StepCopy> = {
  1: {
    title: "Connect your providers",
    subtitle: "Sign in to at least one AI CLI to get started.",
  },
  2: {
    title: "Upload your resume",
    subtitle: "We will convert it to LaTeX and pull your contact details.",
  },
  3: {
    title: "Prepare your profile",
    subtitle: "Pick a model for each step, then start them.",
  },
  4: {
    title: "What roles are you looking for?",
    subtitle: "Pick a starting track and level. You can adjust any filter later in Settings.",
  },
  5: {
    title: "Experience & work authorization",
    subtitle: "Add the basics companies ask for on most applications.",
  },
  6: {
    title: "Supporting documents",
    subtitle: "Add project notes, brag docs, or writing samples if you have them. Optional.",
  },
};

/** What the profile step says once its agents have started. */
const STARTED_AGENTS_COPY: Record<Exclude<OnboardingAgentsPhase, "configure">, StepCopy> = {
  running: {
    title: "Preparing your profile",
    subtitle: "Converting your resume to LaTeX and checking your links.",
  },
  ready: {
    title: "Check your details",
    subtitle: "Review what we pulled from your resume and edit anything that looks off.",
  },
};

const DEFAULT_PROFILE_FORM: ProfileFormState = {
  fullName: "",
  email: "",
  phone: "",
  location: "",
  linkedin: "",
  github: "",
  twitter: "",
  website: "",
  yearsExperienceText: "2",
  maxRequiredExperienceYears: DEFAULT_ONBOARDING_DISCOVERY.maxRequiredExperienceYears,
  minSalaryText: "",
  salaryCurrency: "USD",
  targetRoles: [...DEFAULT_ONBOARDING_DISCOVERY.targetRoles],
  excludedKeywords: [...DEFAULT_ONBOARDING_DISCOVERY.excludedTitleKeywords],
  targetLocations: ["San Francisco", "New York", "Toronto", "United States", "Canada"],
  allowedRemotePolicies: ["remote", "hybrid"],
  citizenship: "",
  workAuthorization: "yes",
  authorizedCountries: ["United States"],
  unauthorizedCountries: [],
  sponsorshipNow: "no",
  sponsorshipLater: "no",
  willingToRelocate: "unknown",
  noticePeriod: "",
  demographics: { ...DEFAULT_DEMOGRAPHICS },
};

function parseNonNegativeNumber(value: string, fallback = 0): number {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.min(65, parsed);
}

function replaceProvider(updated: ProviderHealth) {
  return (prev: OnboardingStateResponse | undefined): OnboardingStateResponse | undefined =>
    prev && {
      ...prev,
      providers: prev.providers.map((item) =>
        item.provider === updated.provider ? updated : item,
      ),
    };
}

export function OnboardingFlow({
  onCompleted,
}: {
  onCompleted: (missionControl: MissionControlResponse) => void;
}) {
  const queryClient = useQueryClient();

  const [step, setStep] = useState<OnboardingStep>(1);
  // The furthest step reached, so the progress dashes can jump back and forth.
  const [furthestStep, setFurthestStep] = useState<OnboardingStep>(1);
  const [pickedAgentModels, setPickedAgentModels] = useState<
    Record<OnboardingAgentKind, ModelPickerValue | null>
  >({ resume_conversion: null, resume_research: null });
  const [hydrated, setHydrated] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState>(DEFAULT_PROFILE_FORM);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [resumeUploadError, setResumeUploadError] = useState<string | null>(null);
  const [resumeSuccessPulse, setResumeSuccessPulse] = useState(0);
  const [resumeErrorPulse, setResumeErrorPulse] = useState(0);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docsLastUploadedTitles, setDocsLastUploadedTitles] = useState<string[]>([]);
  const [docsSuccessPulse, setDocsSuccessPulse] = useState(0);
  const [docsErrorPulse, setDocsErrorPulse] = useState(0);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const editedContactFieldsRef = useRef(new Set<string>());
  const appliedSuggestionsRunIdRef = useRef<string | null>(null);
  const experienceLimitTouchedRef = useRef(false);

  const onboardingQuery = useQuery({
    queryKey: queryKeys.onboarding,
    queryFn: () => fetchOnboardingState(),
  });
  const { refetch: refetchOnboarding } = onboardingQuery;
  const refreshProviders = useCallback(() => {
    void refetchOnboarding({ cancelRefetch: false });
  }, [refetchOnboarding]);

  useEffect(() => {
    if (hydrated || !onboardingQuery.data) {
      return;
    }
    const { profile } = onboardingQuery.data;
    if (profile) {
      setProfileForm((prev) => ({
        ...prev,
        fullName: profile.fullName,
        email: profile.email,
        phone: profile.phone,
        location: profile.location,
        linkedin: profile.linkedin,
        github: profile.github,
        twitter: profile.twitter,
        website: profile.website,
        yearsExperienceText: String(profile.yearsExperience),
        maxRequiredExperienceYears: profile.discoveryRules.maxRequiredExperienceYears,
        salaryCurrency: profile.salaryCurrency,
        citizenship: profile.citizenship,
        workAuthorization: profile.workAuthorization,
        authorizedCountries:
          profile.authorizedCountries.length > 0
            ? profile.authorizedCountries
            : prev.authorizedCountries,
        unauthorizedCountries: profile.unauthorizedCountries,
        sponsorshipNow: profile.sponsorshipNow,
        sponsorshipLater: profile.sponsorshipLater,
        willingToRelocate: profile.willingToRelocate,
        noticePeriod: profile.noticePeriod,
        demographics: profile.demographics,
        targetRoles:
          profile.discoveryRules.targetRoles.length > 0
            ? profile.discoveryRules.targetRoles
            : prev.targetRoles,
        excludedKeywords:
          profile.discoveryRules.excludedTitleKeywords.length > 0
            ? profile.discoveryRules.excludedTitleKeywords
            : prev.excludedKeywords,
        allowedRemotePolicies:
          profile.discoveryRules.allowedRemotePolicies.length > 0
            ? profile.discoveryRules.allowedRemotePolicies
            : prev.allowedRemotePolicies,
        targetLocations:
          profile.discoveryRules.targetLocations.length > 0
            ? profile.discoveryRules.targetLocations
            : prev.targetLocations,
        minSalaryText:
          profile.discoveryRules.minSalaryUsd !== null
            ? String(profile.discoveryRules.minSalaryUsd)
            : "",
      }));
    }
    setHydrated(true);
  }, [hydrated, onboardingQuery.data]);

  const providers = onboardingQuery.data?.providers ?? [];
  const baseResume = onboardingQuery.data?.baseResume ?? null;
  const supportingDocs = onboardingQuery.data?.supportingDocs ?? [];
  const agents = onboardingQuery.data?.agents ?? { conversion: null, research: null };
  const agentModels: Record<OnboardingAgentKind, ModelPickerValue | null> = {
    resume_conversion: resolveAgentModel(providers, pickedAgentModels.resume_conversion),
    resume_research: resolveAgentModel(providers, pickedAgentModels.resume_research),
  };

  const anyAgentRunning =
    agents.conversion?.status === "queued" ||
    agents.conversion?.status === "running" ||
    agents.research?.status === "queued" ||
    agents.research?.status === "running";

  // Lightweight SQLite read fallback in case an SSE frame is missed during reconnection.
  useEffect(() => {
    if (!anyAgentRunning) {
      return;
    }
    let cancelled = false;
    const interval = window.setInterval(() => {
      void fetchOnboardingAgents()
        .then((latest) => {
          if (cancelled) {
            return;
          }
          queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
            prev ? { ...prev, agents: latest } : prev,
          );
        })
        .catch(() => {
          // Ignore transient poll errors; SSE remains primary transport.
        });
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [anyAgentRunning, queryClient]);

  // Auto-fill any empty, unedited Personal Info fields once profile research discovers contact details.
  useEffect(() => {
    const researchRun = agents.research;
    if (
      !researchRun ||
      researchRun.status !== "succeeded" ||
      !researchRun.contactSuggestions ||
      appliedSuggestionsRunIdRef.current === researchRun.id
    ) {
      return;
    }
    const suggestions = researchRun.contactSuggestions;
    appliedSuggestionsRunIdRef.current = researchRun.id;
    setProfileForm((prev) => {
      const next = { ...prev };
      const fields = [
        "fullName",
        "email",
        "phone",
        "location",
        "linkedin",
        "github",
        "website",
      ] as const;
      for (const field of fields) {
        const suggested = suggestions[field];
        if (
          suggested &&
          next[field].trim().length === 0 &&
          !editedContactFieldsRef.current.has(field)
        ) {
          next[field] = suggested;
        }
      }
      return next;
    });
  }, [agents.research]);

  // Each agent starts on its own model, so each kind is its own start request.
  const startAgentsMutation = useMutation({
    mutationFn: async (input: { kinds: OnboardingAgentKind[]; force?: boolean }) => {
      for (const kind of input.kinds) {
        const latest = await startOnboardingAgents({
          kinds: [kind],
          force: input.force,
          ...agentModels[kind],
        });
        queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
          prev ? { ...prev, agents: latest } : prev,
        );
      }
    },
  });

  // Runs one at a time, so the server ends on the last star clicked.
  const favoritesMutation = useMutation({
    scope: { id: "onboarding-favorites" },
    mutationFn: ({
      provider,
      favoriteModels,
    }: { provider: CliProvider; favoriteModels: string[] }) =>
      updateProviderPreference(provider, { favoriteModels }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding });
    },
  });

  const logoutMutation = useMutation({
    mutationFn: (provider: CliProvider) => logoutProvider(provider),
    onSuccess: (response) => {
      queryClient.setQueryData<OnboardingStateResponse>(
        queryKeys.onboarding,
        replaceProvider(response.provider),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    },
  });

  const resumeUploadMutation = useMutation({
    mutationFn: (file: File) => uploadOnboardingResume(file),
    onMutate: () => {
      setResumeUploadError(null);
      setValidationError(null);
    },
    onSuccess: (response) => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        prev
          ? {
              ...prev,
              baseResume: response.doc,
              agents: { conversion: null, research: null },
            }
          : prev,
      );
      appliedSuggestionsRunIdRef.current = null;
      setResumeSuccessPulse((prev) => prev + 1);
    },
    onError: (error) => {
      setResumeUploadError(error.message);
      setResumeErrorPulse((prev) => prev + 1);
    },
  });

  const resumeDeleteMutation = useMutation({
    mutationFn: () => deleteOnboardingResume(),
    onMutate: () => {
      setResumeUploadError(null);
      setValidationError(null);
    },
    onSuccess: () => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        prev
          ? {
              ...prev,
              baseResume: null,
              agents: { conversion: null, research: null },
            }
          : prev,
      );
      appliedSuggestionsRunIdRef.current = null;
    },
    onError: (error) => {
      setResumeUploadError(error.message);
      setResumeErrorPulse((prev) => prev + 1);
    },
  });

  const supportingUploadMutation = useMutation({
    mutationFn: async (files: readonly File[]) => {
      const uploaded = [];
      let failedMessage: string | null = null;
      for (const file of files) {
        try {
          const res = await uploadSupportingDoc(file);
          uploaded.push(res.doc);
        } catch (err) {
          const msg = err instanceof Error ? err.message : `Failed to upload ${file.name}.`;
          failedMessage = failedMessage ? `${failedMessage} ${msg}` : msg;
        }
      }
      return { uploaded, failedMessage };
    },
    onMutate: () => {
      setDocsError(null);
    },
    onSuccess: ({ uploaded, failedMessage }) => {
      if (uploaded.length > 0) {
        queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
          prev ? { ...prev, supportingDocs: [...uploaded, ...prev.supportingDocs] } : prev,
        );
      }
      if (failedMessage) {
        setDocsError(failedMessage);
        setDocsLastUploadedTitles([]);
        setDocsErrorPulse((prev) => prev + 1);
      } else if (uploaded.length > 0) {
        setDocsLastUploadedTitles(uploaded.map((doc) => doc.title));
        setDocsSuccessPulse((prev) => prev + 1);
      }
    },
    onError: (error) => {
      setDocsError(error.message);
      setDocsLastUploadedTitles([]);
      setDocsErrorPulse((prev) => prev + 1);
    },
  });

  const deleteSupportingMutation = useMutation({
    mutationFn: (id: string) => deleteSupportingDoc(id),
    onMutate: (id) => {
      setDeletingDocId(id);
      setDocsError(null);
    },
    onSuccess: (response) => {
      let deletedTitle: string | null = null;
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) => {
        if (!prev) {
          return prev;
        }
        deletedTitle = prev.supportingDocs.find((doc) => doc.id === response.id)?.title ?? null;
        return {
          ...prev,
          supportingDocs: prev.supportingDocs.filter((doc) => doc.id !== response.id),
        };
      });
      if (deletedTitle) {
        setDocsLastUploadedTitles((prev) => prev.filter((title) => title !== deletedTitle));
      }
    },
    onError: (error) => {
      setDocsError(error.message);
    },
    onSettled: () => {
      setDeletingDocId(null);
    },
  });

  const completeMutation = useMutation({
    mutationFn: () => {
      const parsedMinSalary =
        profileForm.minSalaryText.trim().length > 0
          ? Number(profileForm.minSalaryText.trim())
          : null;
      const minSalaryUsd =
        parsedMinSalary !== null && Number.isFinite(parsedMinSalary) && parsedMinSalary > 0
          ? Math.round(parsedMinSalary)
          : null;

      return completeOnboarding({
        profile: {
          fullName: profileForm.fullName.trim(),
          email: profileForm.email.trim(),
          phone: profileForm.phone.trim(),
          location: profileForm.location.trim(),
          linkedin: profileForm.linkedin.trim(),
          github: profileForm.github.trim(),
          twitter: profileForm.twitter.trim(),
          website: profileForm.website.trim(),
          summary: "",
          yearsExperience: parseNonNegativeNumber(profileForm.yearsExperienceText, 0),
          salaryCurrency: profileForm.salaryCurrency,
          citizenship: profileForm.citizenship.trim(),
          workAuthorization: profileForm.workAuthorization,
          authorizedCountries: profileForm.authorizedCountries,
          unauthorizedCountries: profileForm.unauthorizedCountries,
          sponsorshipNow: profileForm.sponsorshipNow,
          sponsorshipLater: profileForm.sponsorshipLater,
          willingToRelocate: profileForm.willingToRelocate,
          noticePeriod: profileForm.noticePeriod.trim(),
          demographics: profileForm.demographics,
          targetRoles: profileForm.targetRoles,
          discoveryRules: {
            targetRoles: profileForm.targetRoles,
            excludedTitleKeywords: profileForm.excludedKeywords,
            allowedRemotePolicies: profileForm.allowedRemotePolicies,
            targetLocations: profileForm.targetLocations,
            minSalaryUsd,
            maxRequiredExperienceYears: profileForm.maxRequiredExperienceYears,
          },
        },
        daemonState: "running",
      });
    },
    onSuccess: (updatedMissionControl) => {
      queryClient.setQueryData(queryKeys.missionControl, updatedMissionControl);
      void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding });
      onCompleted(updatedMissionControl);
    },
  });

  const handleToggleFavoriteModel = (provider: CliProvider, modelId: string) => {
    const current = providers.find((item) => item.provider === provider);
    if (!current) {
      return;
    }
    const updated = {
      ...current,
      models: current.models.map((model) =>
        model.id === modelId ? { ...model, favorite: !model.favorite } : model,
      ),
    };
    // A status check already under way would put the old star back.
    void queryClient.cancelQueries({ queryKey: queryKeys.onboarding });
    queryClient.setQueryData<OnboardingStateResponse>(
      queryKeys.onboarding,
      replaceProvider(updated),
    );
    favoritesMutation.mutate({
      provider,
      favoriteModels: updated.models.filter((model) => model.favorite).map((model) => model.id),
    });
  };

  const validateResumeStep = (): boolean => {
    if (!baseResume) {
      setValidationError("Upload your resume to continue.");
      return false;
    }
    setValidationError(null);
    return true;
  };

  const validatePersonalInfoStep = (): boolean => {
    if (profileForm.fullName.trim().length === 0) {
      setValidationError("Enter your full name.");
      return false;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profileForm.email.trim())) {
      setValidationError("Enter a valid email address.");
      return false;
    }
    if (profileForm.location.trim().length === 0) {
      setValidationError("Enter your current location.");
      return false;
    }
    setValidationError(null);
    return true;
  };

  const agentsPhase = onboardingAgentsPhase(agents, startAgentsMutation.isPending);
  const agentsToStart: OnboardingAgentKind[] = [];
  if (!agents.conversion) agentsToStart.push("resume_conversion");
  if (!agents.research) agentsToStart.push("resume_research");
  const canStartAgents =
    agentsToStart.length > 0 && !anyAgentRunning && !startAgentsMutation.isPending;

  const hasConnectedProvider = providers.some(isConnected);
  const canAdvance =
    step === 1 ? hasConnectedProvider : step === 3 ? agentsPhase === "ready" : step < TOTAL_STEPS;
  const isReachable = (target: OnboardingStep) =>
    target <= furthestStep && (target <= 3 || agentsPhase === "ready");

  const goToStep = (next: OnboardingStep) => {
    setValidationError(null);
    setStep(next);
    setFurthestStep((prev) => (next > prev ? next : prev));
  };

  const handleContinue = () => {
    if (step === 2 && !validateResumeStep()) {
      return;
    }
    if (step === 3 && !validatePersonalInfoStep()) {
      return;
    }
    if (step < TOTAL_STEPS) {
      goToStep((step + 1) as OnboardingStep);
    }
  };

  const handleBack = () => {
    if (step > 1) {
      goToStep((step - 1) as OnboardingStep);
    }
  };

  const handleFinish = () => {
    if (!validateResumeStep()) {
      setStep(2);
      return;
    }
    if (agentsPhase !== "ready") {
      setStep(3);
      setValidationError("Your profile isn't ready yet. Finish this step first.");
      return;
    }
    if (!validatePersonalInfoStep()) {
      setStep(3);
      return;
    }
    setValidationError(null);
    completeMutation.mutate();
  };

  const copy =
    step === 3 && agentsPhase !== "configure" ? STARTED_AGENTS_COPY[agentsPhase] : STEP_COPY[step];

  const footerError =
    validationError ??
    completeMutation.error?.message ??
    (step === 1 ? (logoutMutation.error ?? onboardingQuery.error)?.message : undefined) ??
    (step === 3 ? (startAgentsMutation.error ?? favoritesMutation.error)?.message : undefined);

  let footerAction: ReactNode;
  if (step === 1 && !hasConnectedProvider) {
    footerAction =
      providers.length > 0 ? (
        <p className="text-sm text-muted-foreground">Sign in to any provider above to continue</p>
      ) : null;
  } else if (step === 3 && canStartAgents) {
    footerAction = (
      <StepAction onClick={() => startAgentsMutation.mutate({ kinds: agentsToStart })}>
        <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
        Start agents
      </StepAction>
    );
  } else if (step === 3 && agentsPhase !== "ready") {
    footerAction = <StepAction busy>Preparing profile...</StepAction>;
  } else if (step === TOTAL_STEPS) {
    footerAction = (
      <StepAction busy={completeMutation.isPending} onClick={handleFinish}>
        {completeMutation.isPending ? (
          "Saving setup..."
        ) : (
          <>
            <Check className="h-4 w-4" aria-hidden="true" />
            Finish setup
          </>
        )}
      </StepAction>
    );
  } else {
    footerAction = (
      <div className={cn(step === 1 && "onboarding-step-enter")}>
        <StepAction icon="arrow" onClick={handleContinue}>
          Continue
        </StepAction>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-background text-foreground">
      {/* Brand mark in the top bar, after the traffic lights in the macOS app */}
      <div className="titlebar-inset absolute top-0 left-0 flex h-[var(--workspace-topbar-height)] items-center gap-2 px-6">
        <NightswatchLogo className="h-6 w-6" />
        <span className="text-sm font-semibold tracking-tight lowercase text-foreground">
          nightswatch
        </span>
      </div>

      {/* Step progress: arrows step back and forth, dashes jump to any step already reached */}
      <nav
        aria-label={`Step ${step} of ${TOTAL_STEPS}`}
        className="mt-[var(--workspace-topbar-height)] flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-center gap-1 sm:mt-0"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous step"
          disabled={step === 1}
          onClick={handleBack}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <div className="flex items-center">
          {Array.from({ length: TOTAL_STEPS }, (_, index) => {
            const dashStep = (index + 1) as OnboardingStep;
            const reachable = isReachable(dashStep);
            return (
              <button
                key={dashStep}
                type="button"
                aria-label={`Go to step ${dashStep}: ${STEP_COPY[dashStep].title}`}
                aria-current={dashStep === step ? "step" : undefined}
                disabled={!reachable}
                onClick={() => goToStep(dashStep)}
                className="group flex h-7 cursor-pointer items-center px-[3px] disabled:cursor-default"
              >
                <span
                  className={cn(
                    "h-0.5 w-6 rounded-full transition-colors",
                    dashStep <= step
                      ? "bg-foreground"
                      : reachable
                        ? "bg-muted-foreground/50 group-hover:bg-muted-foreground"
                        : "bg-input",
                  )}
                />
              </button>
            );
          })}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next step"
          disabled={!canAdvance}
          onClick={handleContinue}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </nav>

      <section
        aria-label="Onboarding setup"
        className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-6 pb-4"
      >
        {/* As tall as the tallest step, so the footer stays in the same spot on every step */}
        <div className="flex flex-col justify-center sm:min-h-[36.5rem]">
          <div
            key={step === 3 ? `3-${agentsPhase}` : step}
            className="onboarding-step-enter space-y-6"
          >
            <header className="space-y-1 text-center">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {copy.title}
              </h1>
              <p className="text-[15px] text-muted-foreground">{copy.subtitle}</p>
            </header>

            {step === 1 ? (
              <OnboardingProvidersStep
                providers={providers}
                isRefreshing={onboardingQuery.isFetching}
                signingOut={logoutMutation.isPending ? logoutMutation.variables : null}
                onRefresh={refreshProviders}
                onLogout={(provider) => logoutMutation.mutate(provider)}
              />
            ) : null}

            {step === 2 ? (
              <ResumeStep
                baseResume={baseResume}
                isUploading={resumeUploadMutation.isPending}
                isDeleting={resumeDeleteMutation.isPending}
                uploadError={resumeUploadError}
                uploadSuccessPulse={resumeSuccessPulse}
                uploadErrorPulse={resumeErrorPulse}
                onUploadFile={(file) => resumeUploadMutation.mutate(file)}
                onDeleteResume={() => resumeDeleteMutation.mutate()}
              />
            ) : null}

            {step === 3 ? (
              <PrepareProfileStep
                phase={agentsPhase}
                agents={agents}
                isStarting={startAgentsMutation.isPending}
                agentModels={agentModels}
                providers={providers}
                form={profileForm}
                onModelChange={(kind, next) =>
                  setPickedAgentModels((prev) => ({ ...prev, [kind]: next }))
                }
                onToggleFavorite={handleToggleFavoriteModel}
                onRetry={(kind) => startAgentsMutation.mutate({ kinds: [kind], force: true })}
                onFormChange={(patch) => {
                  for (const key of Object.keys(patch)) {
                    editedContactFieldsRef.current.add(key);
                  }
                  setProfileForm((prev) => ({ ...prev, ...patch }));
                }}
              />
            ) : null}

            {step === 4 ? (
              <JobPreferencesStep
                form={profileForm}
                onChange={(patch) => setProfileForm((prev) => ({ ...prev, ...patch }))}
                onExperienceLimitTouched={() => {
                  experienceLimitTouchedRef.current = true;
                }}
              />
            ) : null}

            {step === 5 ? (
              <ExperienceLogisticsStep
                form={profileForm}
                preserveExperienceLimit={experienceLimitTouchedRef.current}
                onChange={(patch) => setProfileForm((prev) => ({ ...prev, ...patch }))}
              />
            ) : null}

            {step === 6 ? (
              <SupportingDocsStep
                docs={supportingDocs}
                isUploading={supportingUploadMutation.isPending}
                deletingId={deletingDocId}
                error={docsError}
                lastUploadedTitles={docsLastUploadedTitles}
                uploadSuccessPulse={docsSuccessPulse}
                uploadErrorPulse={docsErrorPulse}
                onUploadFiles={(files) => supportingUploadMutation.mutate(files)}
                onDeleteDoc={(id) => deleteSupportingMutation.mutate(id)}
              />
            ) : null}
          </div>
        </div>

        {/* A line for errors and hints over one centered action, both always the same height */}
        <footer className="flex flex-col items-center">
          <div className="flex min-h-7 items-start text-center text-sm">
            {footerError ? (
              <p role="alert" title={footerError} className="line-clamp-2 text-error-foreground">
                {footerError}
              </p>
            ) : step === 3 && agentsPhase === "running" && !canStartAgents ? (
              <p className="text-muted-foreground">
                Your autofilled details will appear here once both agents finish.
              </p>
            ) : null}
          </div>
          <div className="flex h-10 items-center justify-center">{footerAction}</div>
        </footer>
      </section>
    </div>
  );
}
