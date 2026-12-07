import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { ExperienceLogisticsStep } from "@/components/onboarding/ExperienceLogisticsStep";
import { JobPreferencesStep } from "@/components/onboarding/JobPreferencesStep";
import { PersonalInfoStep } from "@/components/onboarding/PersonalInfoStep";
import { ProvidersStep } from "@/components/onboarding/ProvidersStep";
import { ResumeStep } from "@/components/onboarding/ResumeStep";
import { SupportingDocsStep } from "@/components/onboarding/SupportingDocsStep";
import type { ProfileFormState } from "@/components/onboarding/types";
import { Button } from "@/components/ui/button";
import {
  completeOnboarding,
  deleteSupportingDoc,
  fetchOnboardingState,
  logoutProvider,
  queryKeys,
  saveSupportingDocText,
  updateProviderPreference,
  uploadOnboardingResume,
  uploadSupportingDoc,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  CliProvider,
  MissionControlResponse,
  OnboardingStateResponse,
  ProviderHealth,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useEffect, useState } from "react";

type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6;

const TOTAL_STEPS = 6;

const STEP_COPY: Record<OnboardingStep, { title: string; subtitle: string }> = {
  1: {
    title: "Connect your providers",
    subtitle: "Sign in with your subscription CLIs and star your favourite models.",
  },
  2: {
    title: "Upload your resume",
    subtitle: "We'll store it now and run LaTeX conversion and research later.",
  },
  3: {
    title: "Your personal info",
    subtitle: "Click any field to edit. Used to pre-fill job applications.",
  },
  4: {
    title: "What roles are you targeting?",
    subtitle: "Type and press Enter to add roles, exclusions, seniority, and locations.",
  },
  5: {
    title: "Experience & logistics",
    subtitle: "Set your experience range, minimum salary, and work authorization.",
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
  website: "",
  yearsExperienceText: "3",
  experienceMinYears: 0,
  experienceMaxYears: 5,
  minSalaryText: "150000",
  salaryCurrency: "USD",
  targetRoles: ["Software Engineer", "Full-Stack Engineer"],
  excludedKeywords: ["Intern", "Sales"],
  requiredSeniority: [],
  targetLocations: ["San Francisco", "New York", "United States"],
  allowedRemotePolicies: ["remote", "hybrid"],
  workAuthorization: "Authorized to work without sponsorship",
  authorizedCountries: ["United States"],
  sponsorshipNow: "no",
  sponsorshipLater: "no",
  willingToRelocate: "unknown",
  noticePeriod: "",
  operatingMode: "approve_before_submit",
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
  const [hydrated, setHydrated] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState>(DEFAULT_PROFILE_FORM);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [providerActionError, setProviderActionError] = useState<string | null>(null);
  const [busyProvider, setBusyProvider] = useState<CliProvider | null>(null);
  const [resumeUploadError, setResumeUploadError] = useState<string | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);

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
        website: profile.website,
        yearsExperienceText: String(profile.yearsExperience),
        experienceMinYears: profile.experienceMinYears,
        experienceMaxYears: profile.experienceMaxYears,
        salaryCurrency: profile.salaryCurrency,
        workAuthorization: profile.workAuthorization,
        authorizedCountries:
          profile.authorizedCountries.length > 0
            ? profile.authorizedCountries
            : prev.authorizedCountries,
        sponsorshipNow: profile.sponsorshipNow,
        sponsorshipLater: profile.sponsorshipLater,
        willingToRelocate: profile.willingToRelocate,
        noticePeriod: profile.noticePeriod,
        targetRoles:
          profile.discoveryRules.targetRoles.length > 0
            ? profile.discoveryRules.targetRoles
            : prev.targetRoles,
        excludedKeywords:
          profile.discoveryRules.excludedTitleKeywords.length > 0
            ? profile.discoveryRules.excludedTitleKeywords
            : prev.excludedKeywords,
        requiredSeniority: profile.discoveryRules.requiredSeniority,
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
        prev ? { ...prev, baseResume: response.doc } : prev,
      );
    },
    onError: (error) => {
      setResumeUploadError(error.message);
    },
  });

  const supportingUploadMutation = useMutation({
    mutationFn: async (
      input:
        | { kind: "files"; files: readonly File[] }
        | { kind: "note"; title: string; content: string },
    ) => {
      if (input.kind === "note") {
        const res = await saveSupportingDocText({ title: input.title, content: input.content });
        return [res.doc];
      }
      const uploaded = [];
      for (const file of input.files) {
        const res = await uploadSupportingDoc(file);
        uploaded.push(res.doc);
      }
      return uploaded;
    },
    onMutate: () => {
      setDocsError(null);
    },
    onSuccess: (createdDocs) => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        prev ? { ...prev, supportingDocs: [...createdDocs, ...prev.supportingDocs] } : prev,
      );
    },
    onError: (error) => {
      setDocsError(error.message);
    },
  });

  const deleteSupportingMutation = useMutation({
    mutationFn: (id: string) => deleteSupportingDoc(id),
    onMutate: (id) => {
      setDeletingDocId(id);
      setDocsError(null);
    },
    onSuccess: (response) => {
      queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) =>
        prev
          ? {
              ...prev,
              supportingDocs: prev.supportingDocs.filter((doc) => doc.id !== response.id),
            }
          : prev,
      );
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
          website: profileForm.website.trim(),
          summary: "",
          yearsExperience: parseNonNegativeNumber(profileForm.yearsExperienceText, 0),
          experienceMinYears: profileForm.experienceMinYears,
          experienceMaxYears: profileForm.experienceMaxYears,
          salaryCurrency: profileForm.salaryCurrency,
          workAuthorization: profileForm.workAuthorization.trim() || "Unspecified",
          authorizedCountries: profileForm.authorizedCountries,
          sponsorshipNow: profileForm.sponsorshipNow,
          sponsorshipLater: profileForm.sponsorshipLater,
          willingToRelocate: profileForm.willingToRelocate,
          noticePeriod: profileForm.noticePeriod.trim(),
          targetRoles: profileForm.targetRoles,
          discoveryRules: {
            targetRoles: profileForm.targetRoles,
            excludedTitleKeywords: profileForm.excludedKeywords,
            requiredSeniority: profileForm.requiredSeniority,
            allowedRemotePolicies: profileForm.allowedRemotePolicies,
            targetLocations: profileForm.targetLocations,
            minSalaryUsd,
          },
        },
        operatingMode: profileForm.operatingMode,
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

  const handleContinue = () => {
    if (step === 2 && !validateResumeStep()) {
      return;
    }
    if (step === 3 && !validatePersonalInfoStep()) {
      return;
    }
    setValidationError(null);
    setStep((prev) => (prev < TOTAL_STEPS ? ((prev + 1) as OnboardingStep) : prev));
  };

  const handleFinish = () => {
    if (!validateResumeStep()) {
      setStep(2);
      return;
    }
    if (!validatePersonalInfoStep()) {
      setStep(3);
      return;
    }
    setValidationError(null);
    completeMutation.mutate();
  };

  const copy = STEP_COPY[step];

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-6 py-8 text-foreground">
      {/* Subtle brand mark anchored top-left */}
      <div className="fixed top-5 left-6 flex items-center gap-2">
        <NightswatchLogo className="h-6 w-6" />
        <span className="text-sm font-semibold tracking-tight lowercase text-foreground">
          nightswatch
        </span>
      </div>

      <section aria-label="Onboarding setup" className="flex w-full max-w-3xl flex-col">
        {/* Horizontal dash progress indicator (non-clickable) */}
        <div
          aria-label={`Step ${step} of ${TOTAL_STEPS}`}
          className="mb-6 flex items-center justify-center gap-1.5"
        >
          {Array.from({ length: TOTAL_STEPS }, (_, index) => {
            const dashStep = index + 1;
            const filled = dashStep <= step;
            return (
              <span
                key={dashStep}
                aria-hidden="true"
                className={cn(
                  "h-0.5 w-6 rounded-full transition-colors",
                  filled ? "bg-foreground" : "bg-border",
                )}
              />
            );
          })}
        </div>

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
              uploadError={resumeUploadError}
              onUploadFile={(file) => resumeUploadMutation.mutate(file)}
            />
          ) : null}

          {step === 3 ? (
            <PersonalInfoStep
              form={profileForm}
              onChange={(patch) => setProfileForm((prev) => ({ ...prev, ...patch }))}
            />
          ) : null}

          {step === 4 ? (
            <JobPreferencesStep
              form={profileForm}
              onChange={(patch) => setProfileForm((prev) => ({ ...prev, ...patch }))}
            />
          ) : null}

          {step === 5 ? (
            <ExperienceLogisticsStep
              form={profileForm}
              onChange={(patch) => setProfileForm((prev) => ({ ...prev, ...patch }))}
            />
          ) : null}

          {step === 6 ? (
            <SupportingDocsStep
              docs={supportingDocs}
              isUploading={supportingUploadMutation.isPending}
              deletingId={deletingDocId}
              error={docsError}
              onUploadFiles={(files) => supportingUploadMutation.mutate({ kind: "files", files })}
              onAddNote={(input) => supportingUploadMutation.mutate({ kind: "note", ...input })}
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

        {/* Fixed-position footer navigation */}
        <div className="mt-4 flex items-center gap-3">
          {step > 1 ? (
            <Button
              variant="ghost"
              size="lg"
              onClick={() => {
                setValidationError(null);
                setStep((prev) => (prev > 1 ? ((prev - 1) as OnboardingStep) : prev));
              }}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </Button>
          ) : null}

          {step < TOTAL_STEPS ? (
            <Button size="lg" className="flex-1" onClick={handleContinue}>
              Continue
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : (
            <Button
              size="lg"
              className="flex-1"
              disabled={completeMutation.isPending}
              onClick={handleFinish}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              {completeMutation.isPending ? "Saving setup..." : "Finish setup"}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
