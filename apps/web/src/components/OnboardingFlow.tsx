import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { completeOnboarding, fetchOnboardingState, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  CliProvider,
  MissionControlResponse,
  OperatingMode,
  RemotePolicyKind,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Upload,
} from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";

type OnboardingStep = 1 | 2 | 3;

const REMOTE_POLICIES: ReadonlyArray<{ value: RemotePolicyKind; label: string }> = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];

const INITIAL_MODES: ReadonlyArray<{ value: OperatingMode; label: string; hint: string }> = [
  {
    value: "approve_before_submit",
    label: "Approve Before Submit",
    hint: "Prepare resumes and answers, then pause for your review.",
  },
  {
    value: "discover",
    label: "Discover",
    hint: "Index and filter postings without tailoring or submitting.",
  },
  {
    value: "full_autopilot",
    label: "Full Autopilot",
    hint: "Run the full pipeline automatically for matched postings.",
  },
];

function parseCsv(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function formatProviderName(provider: CliProvider): string {
  switch (provider) {
    case "codex":
      return "Codex CLI";
    case "claude":
      return "Claude Code";
    case "agy":
      return "Antigravity (agy)";
    default: {
      const _exhaustive: never = provider;
      return _exhaustive;
    }
  }
}

export function OnboardingFlow({
  onCompleted,
}: {
  onCompleted: (missionControl: MissionControlResponse) => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<OnboardingStep>(1);
  const [copiedProvider, setCopiedProvider] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Step 2: Profile & Base Resume
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [location, setLocation] = useState("");
  const [workAuthorization, setWorkAuthorization] = useState(
    "Authorized to work without sponsorship",
  );
  const [summary, setSummary] = useState("");
  const [resumeTitle, setResumeTitle] = useState("Base Resume (LaTeX)");
  const [resumeContent, setResumeContent] = useState("");

  // Step 3: Discovery Filters
  const [targetRolesText, setTargetRolesText] = useState(
    "Senior Software Engineer, Full-Stack Engineer",
  );
  const [excludedKeywordsText, setExcludedKeywordsText] = useState("Intern, Embedded, Sales");
  const [requiredSeniorityText, setRequiredSeniorityText] = useState("Senior, Staff");
  const [allowedRemotePolicies, setAllowedRemotePolicies] = useState<RemotePolicyKind[]>([
    "remote",
    "hybrid",
  ]);
  const [targetLocationsText, setTargetLocationsText] = useState(
    "San Francisco, New York, United States",
  );
  const [minSalaryText, setMinSalaryText] = useState("180000");
  const [operatingMode, setOperatingMode] = useState<OperatingMode>("approve_before_submit");
  const [validationError, setValidationError] = useState<string | null>(null);

  const onboardingQuery = useQuery({
    queryKey: queryKeys.onboarding,
    queryFn: () => fetchOnboardingState(),
  });

  useEffect(() => {
    if (hydrated || !onboardingQuery.data) {
      return;
    }
    const { profile, baseResume } = onboardingQuery.data;
    if (profile) {
      setFullName(profile.fullName);
      setEmail(profile.email);
      setLocation(profile.location);
      setWorkAuthorization(profile.workAuthorization);
      setSummary(profile.summary);
      if (profile.discoveryRules.targetRoles.length > 0) {
        setTargetRolesText(profile.discoveryRules.targetRoles.join(", "));
      }
      if (profile.discoveryRules.excludedTitleKeywords.length > 0) {
        setExcludedKeywordsText(profile.discoveryRules.excludedTitleKeywords.join(", "));
      }
      if (profile.discoveryRules.requiredSeniority.length > 0) {
        setRequiredSeniorityText(profile.discoveryRules.requiredSeniority.join(", "));
      }
      if (profile.discoveryRules.allowedRemotePolicies.length > 0) {
        setAllowedRemotePolicies(profile.discoveryRules.allowedRemotePolicies);
      }
      if (profile.discoveryRules.targetLocations.length > 0) {
        setTargetLocationsText(profile.discoveryRules.targetLocations.join(", "));
      }
      if (profile.discoveryRules.minSalaryUsd !== null) {
        setMinSalaryText(String(profile.discoveryRules.minSalaryUsd));
      }
    }
    if (baseResume) {
      setResumeTitle(baseResume.title);
      setResumeContent(baseResume.content);
    }
    setHydrated(true);
  }, [hydrated, onboardingQuery.data]);

  const completeMutation = useMutation({
    mutationFn: () => {
      const targetRoles = parseCsv(targetRolesText);
      const parsedMinSalary = minSalaryText.trim().length > 0 ? Number(minSalaryText.trim()) : null;
      const minSalaryUsd =
        parsedMinSalary !== null && Number.isFinite(parsedMinSalary) && parsedMinSalary > 0
          ? Math.round(parsedMinSalary)
          : null;

      return completeOnboarding({
        profile: {
          fullName: fullName.trim(),
          email: email.trim(),
          location: location.trim(),
          summary: summary.trim(),
          workAuthorization: workAuthorization.trim(),
          targetRoles,
          discoveryRules: {
            targetRoles,
            excludedTitleKeywords: parseCsv(excludedKeywordsText),
            requiredSeniority: parseCsv(requiredSeniorityText),
            allowedRemotePolicies,
            targetLocations: parseCsv(targetLocationsText),
            minSalaryUsd,
          },
        },
        baseResume: {
          title: resumeTitle.trim() || "Base Resume (LaTeX)",
          content: resumeContent.trim(),
        },
        operatingMode,
        daemonState: "running",
      });
    },
    onSuccess: (updatedMissionControl) => {
      queryClient.setQueryData(queryKeys.missionControl, updatedMissionControl);
      void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding });
      onCompleted(updatedMissionControl);
    },
  });

  const handleCopyCommand = async (provider: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedProvider(provider);
      setTimeout(() => {
        setCopiedProvider((prev) => (prev === provider ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts; ignore silently.
    }
  };

  const handleResumeFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const text = await file.text();
    setResumeContent(text);
    const cleanedTitle = file.name.replace(/\.[^.]+$/, "");
    if (cleanedTitle.length > 0) {
      setResumeTitle(cleanedTitle);
    }
    setValidationError(null);
  };

  const toggleRemotePolicy = (policy: RemotePolicyKind) => {
    setAllowedRemotePolicies((prev) =>
      prev.includes(policy) ? prev.filter((item) => item !== policy) : [...prev, policy],
    );
  };

  const validateStep2 = (): boolean => {
    if (fullName.trim().length === 0) {
      setValidationError("Enter your full name.");
      return false;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setValidationError("Enter a valid email address.");
      return false;
    }
    if (location.trim().length === 0) {
      setValidationError("Enter your location.");
      return false;
    }
    if (summary.trim().length === 0) {
      setValidationError("Enter a short candidate summary.");
      return false;
    }
    if (resumeContent.trim().length === 0) {
      setValidationError("Upload or paste your base resume.");
      return false;
    }
    setValidationError(null);
    return true;
  };

  const handleFinish = () => {
    if (!validateStep2()) {
      setStep(2);
      return;
    }
    setValidationError(null);
    completeMutation.mutate();
  };

  const providers = onboardingQuery.data?.providers ?? [];
  const installedCount = providers.filter((item) => item.installed).length;

  return (
    <section
      aria-label="Onboarding setup"
      className="rounded-xl border border-border bg-card shadow-sm"
    >
      <div className="border-b border-border px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-info-surface text-info-foreground">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
                Complete your Nightswatch setup
              </h2>
              <p className="text-xs text-muted-foreground">
                Connect a CLI provider, add your base resume, and configure deterministic discovery
                filters.
              </p>
            </div>
          </div>

          <nav aria-label="Onboarding steps" className="flex items-center gap-1.5">
            {[
              { id: 1 as const, label: "1. CLI Providers", icon: Terminal },
              { id: 2 as const, label: "2. Base Resume", icon: FileText },
              { id: 3 as const, label: "3. Discovery Filters", icon: SlidersHorizontal },
            ].map((item) => {
              const active = step === item.id;
              const completed = step > item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setValidationError(null);
                    setStep(item.id);
                  }}
                  aria-current={active ? "step" : undefined}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-primary bg-accent text-foreground"
                      : completed
                        ? "border-border bg-background text-foreground hover:bg-accent"
                        : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {completed ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-success-foreground"
                      aria-hidden="true"
                    />
                  ) : (
                    <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <div className="p-5">
        {step === 1 ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Connect subscription CLI providers
                </h3>
                <p className="text-xs text-muted-foreground">
                  Nightswatch runs keyword extraction and resume tailoring through your installed
                  subscription CLIs. Detected {installedCount} of {providers.length || 3} on PATH.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void onboardingQuery.refetch()}
                disabled={onboardingQuery.isFetching}
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", onboardingQuery.isFetching && "animate-spin")}
                  aria-hidden="true"
                />
                Re-check
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {providers.map((item) => (
                <div
                  key={item.provider}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-3.5"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ProviderIcon provider={item.provider} className="h-4 w-4" />
                        <span className="text-[13px] font-semibold text-foreground">
                          {formatProviderName(item.provider)}
                        </span>
                      </div>
                      <Badge variant={item.installed ? "matched" : "secondary"}>
                        {item.installed ? "Installed" : "Not found"}
                      </Badge>
                    </div>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {item.resolvedPath ?? `Binary "${item.binary}" not on PATH`}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
                    <code className="truncate font-mono text-[11px] text-foreground">
                      {item.loginCommand}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Copy ${item.provider} login command`}
                      onClick={() => void handleCopyCommand(item.provider, item.loginCommand)}
                    >
                      {copiedProvider === item.provider ? (
                        <Check className="h-3.5 w-3.5 text-success-foreground" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Upload base resume &amp; candidate profile
                </h3>
                <p className="text-xs text-muted-foreground">
                  Upload a <code className="font-mono">.tex</code>,{" "}
                  <code className="font-mono">.md</code>, or <code className="font-mono">.txt</code>{" "}
                  resume or paste it below. Plain text is converted into clean LaTeX automatically.
                </p>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".tex,.txt,.md,text/plain"
                  onChange={(event) => void handleResumeFileUpload(event)}
                  className="hidden"
                  aria-label="Upload base resume file"
                />
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload file
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 text-xs">
                <label htmlFor="onboard-full-name" className="block font-medium text-foreground">
                  Full name
                </label>
                <Input
                  id="onboard-full-name"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  placeholder="Alex Rivera"
                  aria-label="Full name"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label htmlFor="onboard-email" className="block font-medium text-foreground">
                  Email
                </label>
                <Input
                  id="onboard-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="alex@example.com"
                  aria-label="Email"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label htmlFor="onboard-location" className="block font-medium text-foreground">
                  Location
                </label>
                <Input
                  id="onboard-location"
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  placeholder="San Francisco, CA"
                  aria-label="Location"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label htmlFor="onboard-work-auth" className="block font-medium text-foreground">
                  Work authorization
                </label>
                <Input
                  id="onboard-work-auth"
                  value={workAuthorization}
                  onChange={(event) => setWorkAuthorization(event.target.value)}
                  placeholder="Authorized to work in the US without sponsorship"
                  aria-label="Work authorization"
                />
              </div>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Candidate summary</span>
              <textarea
                rows={2}
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                placeholder="Staff full-stack engineer focused on TypeScript, React, and distributed systems."
                aria-label="Candidate summary"
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>

            <div className="space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Base resume (LaTeX or text)</span>
                <span className="text-[11px] text-muted-foreground">{resumeTitle}</span>
              </div>
              <textarea
                rows={6}
                value={resumeContent}
                onChange={(event) => setResumeContent(event.target.value)}
                placeholder="Paste your LaTeX resume or plain-text experience bullets..."
                aria-label="Base resume content"
                className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Configure deterministic discovery filters
              </h3>
              <p className="text-xs text-muted-foreground">
                Nightswatch pulls from the built-in Greenhouse, Ashby, and Lever catalog and filters
                postings deterministically against these rules.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 text-xs">
                <label htmlFor="onboard-target-roles" className="block font-medium text-foreground">
                  Target roles (comma-separated)
                </label>
                <Input
                  id="onboard-target-roles"
                  value={targetRolesText}
                  onChange={(event) => setTargetRolesText(event.target.value)}
                  placeholder="Frontend Engineer, Full-Stack Engineer"
                  aria-label="Target roles"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label
                  htmlFor="onboard-excluded-keywords"
                  className="block font-medium text-foreground"
                >
                  Excluded title keywords (comma-separated)
                </label>
                <Input
                  id="onboard-excluded-keywords"
                  value={excludedKeywordsText}
                  onChange={(event) => setExcludedKeywordsText(event.target.value)}
                  placeholder="Intern, Embedded, Sales"
                  aria-label="Excluded title keywords"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label
                  htmlFor="onboard-required-seniority"
                  className="block font-medium text-foreground"
                >
                  Required seniority (comma-separated)
                </label>
                <Input
                  id="onboard-required-seniority"
                  value={requiredSeniorityText}
                  onChange={(event) => setRequiredSeniorityText(event.target.value)}
                  placeholder="Senior, Staff, Lead"
                  aria-label="Required seniority"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label
                  htmlFor="onboard-target-locations"
                  className="block font-medium text-foreground"
                >
                  Target locations (comma-separated)
                </label>
                <Input
                  id="onboard-target-locations"
                  value={targetLocationsText}
                  onChange={(event) => setTargetLocationsText(event.target.value)}
                  placeholder="San Francisco, New York, United States"
                  aria-label="Target locations"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label htmlFor="onboard-min-salary" className="block font-medium text-foreground">
                  Minimum salary (USD)
                </label>
                <Input
                  id="onboard-min-salary"
                  type="number"
                  min={0}
                  step={5000}
                  value={minSalaryText}
                  onChange={(event) => setMinSalaryText(event.target.value)}
                  placeholder="180000"
                  aria-label="Minimum salary USD"
                />
              </div>
              <div className="space-y-1 text-xs">
                <span className="font-medium text-foreground">Allowed work policies</span>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {REMOTE_POLICIES.map((policy) => {
                    const selected = allowedRemotePolicies.includes(policy.value);
                    return (
                      <button
                        key={policy.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleRemotePolicy(policy.value)}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                          selected
                            ? "border-primary bg-accent text-foreground"
                            : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        {selected ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                        {policy.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-foreground">Starting operating mode</span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {INITIAL_MODES.map((option) => {
                  const selected = operatingMode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setOperatingMode(option.value)}
                      className={cn(
                        "cursor-pointer rounded-lg border p-2.5 text-left transition-colors",
                        selected
                          ? "border-primary bg-accent"
                          : "border-border bg-background hover:bg-accent",
                      )}
                    >
                      <div className="text-xs font-semibold text-foreground">{option.label}</div>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        {option.hint}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {validationError ? (
          <p role="alert" className="mt-3 text-xs text-error-foreground">
            {validationError}
          </p>
        ) : null}
        {completeMutation.isError ? (
          <p role="alert" className="mt-3 text-xs text-error-foreground">
            {completeMutation.error.message}
          </p>
        ) : null}

        <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
          <Button
            variant="ghost"
            size="sm"
            disabled={step === 1}
            onClick={() => {
              setValidationError(null);
              setStep((prev) => (prev === 3 ? 2 : 1));
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back
          </Button>

          {step < 3 ? (
            <Button
              size="sm"
              onClick={() => {
                if (step === 2 && !validateStep2()) {
                  return;
                }
                setValidationError(null);
                setStep((prev) => (prev === 1 ? 2 : 3));
              }}
            >
              Continue
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          ) : (
            <Button size="sm" disabled={completeMutation.isPending} onClick={handleFinish}>
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {completeMutation.isPending ? "Saving setup..." : "Finish setup"}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
