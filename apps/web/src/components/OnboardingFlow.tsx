import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { AgentLaunchRow } from "@/components/onboarding/AgentLaunchRow";
import { ExperienceLogisticsStep } from "@/components/onboarding/ExperienceLogisticsStep";
import { JobPreferencesStep } from "@/components/onboarding/JobPreferencesStep";
import { OnboardingAgentCard } from "@/components/onboarding/OnboardingAgentCard";
import { PersonalInfoStep } from "@/components/onboarding/PersonalInfoStep";
import { ProvidersStep } from "@/components/onboarding/ProvidersStep";
import { ResumeStep } from "@/components/onboarding/ResumeStep";
import { SupportingDocsStep } from "@/components/onboarding/SupportingDocsStep";
import { type AgentModelChoice, resolveAgentModel } from "@/components/onboarding/agent-model";
import type { ProfileFormState } from "@/components/onboarding/types";
import { ModelPickerPopover } from "@/components/settings/ModelPickerPopover";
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
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6;

const TOTAL_STEPS = 6;

const STEP_COPY: Record<OnboardingStep, { title: string; subtitle: string }> = {
  1: {
    title: "Connect your providers",
    subtitle: "Sign in with your subscription CLIs and star your favourite models.",
  },
  2: {
    title: "Upload your resume",
    subtitle: "Next, agents convert it to LaTeX and research your public links.",
  },
  3: {
    title: "Your personal info",
    subtitle: "Click any field to edit. Used to pre-fill job applications.",
  },
  4: {
    title: "What roles are you targeting?",
    subtitle: "Pick your role and level. You can fine-tune every filter later in Settings.",
  },
  5: {
    title: "Experience & logistics",
    subtitle: "Set your years of experience, minimum salary, and work authorization.",
  },
  6: {
    title: "Supporting documents",
    subtitle: "Optional — add brag docs, project write-ups, or notes for tailoring.",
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
  targetLocations: ["San Francisco", "New York", "United States"],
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

function replaceProviderInCache(
  prev: OnboardingStateResponse | undefined,
  updated: ProviderHealth,
): OnboardingStateResponse | undefined {
  if (!prev) {
    return prev;
  }
  return {
    ...prev,
    providers: prev.providers.map((item) => (item.provider === updated.provider ? updated : item)),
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
    Record<OnboardingAgentKind, AgentModelChoice | null>
  >({ resume_conversion: null, resume_research: null });
  const [hydrated, setHydrated] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState>(DEFAULT_PROFILE_FORM);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [providerActionError, setProviderActionError] = useState<string | null>(null);
  const [busyProvider, setBusyProvider] = useState<CliProvider | null>(null);
  const [resumeUploadError, setResumeUploadError] = useState<string | null>(null);
  const [resumeSuccessPulse, setResumeSuccessPulse] = useState(0);
  const [resumeErrorPulse, setResumeErrorPulse] = useState(0);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docsLastUploadedTitles, setDocsLastUploadedTitles] = useState<string[]>([]);
  const [docsSuccessPulse, setDocsSuccessPulse] = useState(0);
  const [docsErrorPulse, setDocsErrorPulse] = useState(0);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [retryingKind, setRetryingKind] = useState<OnboardingAgentKind | null>(null);
  const editedContactFieldsRef = useRef(new Set<string>());
  const appliedSuggestionsRunIdRef = useRef<string | null>(null);
  const experienceLimitTouchedRef = useRef(false);

  const onboardingQuery = useQuery({
    queryKey: queryKeys.onboarding,
    queryFn: () => fetchOnboardingState(),
  });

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
  const agentModels: Record<OnboardingAgentKind, AgentModelChoice | null> = {
    resume_conversion: resolveAgentModel(providers, pickedAgentModels.resume_conversion),
    resume_research: resolveAgentModel(providers, pickedAgentModels.resume_research),
  };
  const agentsLaunched = Boolean(agents.conversion || agents.research);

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
      let latest = agents;
      for (const kind of input.kinds) {
        latest = await startOnboardingAgents({
          kinds: [kind],
          force: input.force,
          ...agentModels[kind],
        });
      }
      return latest;
    },
    onMutate: (input) => {
      if (input.force && input.kinds.length === 1) {
        setRetryingKind(input.kinds[0] ?? null);
      }
    },
    onSuccess: (updatedAgents) => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        prev ? { ...prev, agents: updatedAgents } : prev,
      );
    },
    onSettled: () => {
      setRetryingKind(null);
    },
  });

  const providerPrefMutation = useMutation({
    mutationFn: (input: {
      provider: CliProvider;
      enabled?: boolean;
      favoriteModels?: string[];
    }) =>
      updateProviderPreference(input.provider, {
        enabled: input.enabled,
        favoriteModels: input.favoriteModels,
      }),
    onMutate: (input) => {
      setBusyProvider(input.provider);
      setProviderActionError(null);
    },
    onSuccess: (response) => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        replaceProviderInCache(prev, response.provider),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    },
    onError: (error) => {
      setProviderActionError(error.message);
    },
    onSettled: () => {
      setBusyProvider(null);
    },
  });

  const providerLogoutMutation = useMutation({
    mutationFn: (provider: CliProvider) => logoutProvider(provider),
    onMutate: (provider) => {
      setBusyProvider(provider);
      setProviderActionError(null);
    },
    onSuccess: (response) => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        replaceProviderInCache(prev, response.provider),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    },
    onError: (error) => {
      setProviderActionError(error.message);
    },
    onSettled: () => {
      setBusyProvider(null);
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
    const existingFavorites = current.models
      .filter((model) => model.favorite)
      .map((model) => model.id);
    const nextFavorites = existingFavorites.includes(modelId)
      ? existingFavorites.filter((id) => id !== modelId)
      : [...existingFavorites, modelId];
    providerPrefMutation.mutate({ provider, favoriteModels: nextFavorites });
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

  const waitingForAgents = anyAgentRunning || startAgentsMutation.isPending;

  const goToStep = (next: OnboardingStep) => {
    setValidationError(null);
    setStep(next);
    setFurthestStep((prev) => (next > prev ? next : prev));
  };

  const handleContinue = () => {
    if (step === 2) {
      if (!validateResumeStep()) {
        return;
      }
    }
    // Before the agents run, the primary action on this step starts them.
    if (step === 3 && !agentsLaunched) {
      startAgentsMutation.mutate({ kinds: ["resume_conversion", "resume_research"] });
      return;
    }
    // While the agents work, the form is hidden; it's checked again before finishing.
    if (step === 3 && !waitingForAgents && !validatePersonalInfoStep()) {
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
    if (waitingForAgents) {
      setStep(3);
      setValidationError("Your profile is still being prepared. Finish once the agents are done.");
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
    step === 3 && !agentsLaunched
      ? {
          title: "Prepare your profile",
          subtitle: "Choose the model each agent runs on, then start them.",
        }
      : step === 3 && waitingForAgents
        ? {
            title: "Preparing your profile",
            subtitle: "Converting your resume to LaTeX and researching your public links.",
          }
        : STEP_COPY[step];

  const agentModelPicker = (kind: OnboardingAgentKind, title: string) => {
    const model = agentModels[kind];
    return model ? (
      <ModelPickerPopover
        ariaLabel={`Model for ${title}`}
        value={{ ...model, thinkingLevel: "medium" }}
        providers={providers}
        showThinkingLevel={false}
        onChange={({ provider, model: id }) =>
          setPickedAgentModels((prev) => ({ ...prev, [kind]: { provider, model: id } }))
        }
        onToggleFavorite={handleToggleFavoriteModel}
      />
    ) : null;
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-6 py-8 text-foreground">
      {/* Brand mark in the top bar, after the traffic lights in the macOS app */}
      <div className="titlebar-inset fixed top-0 left-0 flex h-[var(--workspace-topbar-height)] items-center gap-2 px-6">
        <NightswatchLogo className="h-6 w-6" />
        <span className="text-sm font-semibold tracking-tight lowercase text-foreground">
          nightswatch
        </span>
      </div>

      <section aria-label="Onboarding setup" className="flex w-full max-w-3xl flex-col">
        {/* Step progress: arrows step back and forth, dashes jump to any step already reached */}
        <nav
          aria-label={`Step ${step} of ${TOTAL_STEPS}`}
          className="mb-6 flex items-center justify-center gap-1"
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
              const reachable = dashStep <= furthestStep;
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
                          : "bg-border",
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
            disabled={step === TOTAL_STEPS}
            onClick={handleContinue}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>

        {/* Centered step heading */}
        <header className="mb-7 space-y-1.5 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{copy.title}</h1>
          <p className="text-base text-muted-foreground">{copy.subtitle}</p>
        </header>

        {/* Fixed-height content stage so Back / Continue stay in the same spot */}
        <div className="min-h-[430px] flex flex-col justify-center">
          {step === 1 ? (
            <ProvidersStep
              providers={providers}
              isRefreshing={onboardingQuery.isFetching}
              busyProvider={busyProvider}
              actionError={providerActionError}
              onRefresh={() => void onboardingQuery.refetch()}
              onToggleEnabled={(provider, enabled) =>
                providerPrefMutation.mutate({ provider, enabled })
              }
              onToggleFavoriteModel={handleToggleFavoriteModel}
              onLogout={(provider) => providerLogoutMutation.mutate(provider)}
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
            <div className="space-y-4">
              {!agentsLaunched ? (
                <section aria-label="Setup agents" className="space-y-2.5">
                  {(
                    [
                      [
                        "resume_conversion",
                        "Convert resume to LaTeX",
                        "Rebuilds your resume in the LaTeX template and checks it compiles.",
                      ],
                      [
                        "resume_research",
                        "Research online profiles",
                        "Reads your GitHub, LinkedIn and site to fill in your profile.",
                      ],
                    ] as const
                  ).map(([kind, title, description]) => (
                    <AgentLaunchRow
                      key={kind}
                      kind={kind}
                      title={title}
                      description={description}
                      model={agentModels[kind]}
                      providers={providers}
                      onModelChange={(next) =>
                        setPickedAgentModels((prev) => ({ ...prev, [kind]: next }))
                      }
                      onToggleFavorite={handleToggleFavoriteModel}
                    />
                  ))}
                </section>
              ) : null}
              {agentsLaunched ? (
                <section aria-label="Onboarding background agents" className="space-y-2.5">
                  {agents.conversion ? (
                    <OnboardingAgentCard
                      run={agents.conversion}
                      isRetrying={retryingKind === "resume_conversion"}
                      modelPicker={agentModelPicker("resume_conversion", agents.conversion.title)}
                      onRetry={() =>
                        startAgentsMutation.mutate({
                          kinds: ["resume_conversion"],
                          force: true,
                        })
                      }
                    />
                  ) : null}
                  {agents.research ? (
                    <OnboardingAgentCard
                      run={agents.research}
                      isRetrying={retryingKind === "resume_research"}
                      modelPicker={agentModelPicker("resume_research", agents.research.title)}
                      onRetry={() =>
                        startAgentsMutation.mutate({
                          kinds: ["resume_research"],
                          force: true,
                        })
                      }
                    />
                  ) : null}
                </section>
              ) : null}

              {agentsLaunched && !waitingForAgents ? (
                <div className="thinking-step-enter">
                  <PersonalInfoStep
                    form={profileForm}
                    onChange={(patch) => {
                      for (const key of Object.keys(patch)) {
                        editedContactFieldsRef.current.add(key);
                      }
                      setProfileForm((prev) => ({ ...prev, ...patch }));
                    }}
                  />
                </div>
              ) : null}
            </div>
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

        {/* Inline error feedback */}
        <div className="mt-3 min-h-6">
          {validationError ? (
            <p role="alert" className="text-center text-sm text-error-foreground">
              {validationError}
            </p>
          ) : completeMutation.isError ? (
            <p role="alert" className="text-center text-sm text-error-foreground">
              {completeMutation.error.message}
            </p>
          ) : null}
        </div>

        {/* Compact footer navigation that stays in the same spot on every step */}
        <div className="mt-4 flex items-center justify-between gap-3">
          {step > 1 ? (
            <Button variant="ghost" size="lg" onClick={handleBack}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back
            </Button>
          ) : (
            <span />
          )}

          {step === 3 && !agentsLaunched ? (
            <Button
              size="lg"
              className="min-w-36"
              disabled={startAgentsMutation.isPending}
              onClick={handleContinue}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Start agents
            </Button>
          ) : step < TOTAL_STEPS ? (
            <Button size="lg" className="min-w-36" onClick={handleContinue}>
              Continue
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          ) : (
            <Button
              size="lg"
              className="min-w-36"
              disabled={completeMutation.isPending}
              onClick={handleFinish}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {completeMutation.isPending ? "Saving setup..." : "Finish setup"}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
