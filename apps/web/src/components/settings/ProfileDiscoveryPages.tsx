import { ExperienceLimitSlider } from "@/components/onboarding/ExperienceLimitSlider";
import { TagPillInput } from "@/components/onboarding/TagPillInput";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import {
  DEFAULT_DEMOGRAPHICS,
  EEO_ETHNICITY_OPTIONS,
  EEO_GENDER_OPTIONS,
  EEO_STATUS_OPTIONS,
} from "@/lib/eeo-options";
import {
  type AppSettings,
  type CandidateDemographics,
  type CandidateProfile,
  type EducationEntry,
  type EeoEthnicity,
  type EeoGender,
  type EeoStatus,
  type KnowledgeDoc,
  type RemotePolicyKind,
  type SalaryCurrency,
  type UpdateAppSettingsRequest,
  type UpdateProfileSettingsInput,
  type YesNoUnknown,
  defaultMaxRequiredExperienceYears,
} from "@nightswatch/shared";
import { FileText, Plus, Trash2, Upload } from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import { SettingsRow, SettingsSection, SettingsSelect, SettingsToggle } from "./SettingsPrimitives";

const YES_NO_OPTIONS: readonly { value: YesNoUnknown; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unknown", label: "Not specified" },
];

const CURRENCY_OPTIONS: readonly { value: SalaryCurrency; label: string }[] = [
  { value: "USD", label: "USD ($)" },
  { value: "CAD", label: "CAD ($)" },
  { value: "EUR", label: "EUR (€)" },
  { value: "GBP", label: "GBP (£)" },
];

const REMOTE_OPTIONS: readonly { value: RemotePolicyKind; label: string }[] = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];

export function createProfileDraft(profile: CandidateProfile | null): UpdateProfileSettingsInput {
  return {
    fullName: profile?.fullName ?? "",
    email: profile?.email ?? "",
    address: profile?.address,
    conflictOfInterest: profile?.conflictOfInterest ?? "unknown",
    phone: profile?.phone ?? "",
    location: profile?.location ?? "",
    linkedin: profile?.linkedin ?? "",
    github: profile?.github ?? "",
    website: profile?.website ?? "",
    summary: profile?.summary ?? "",
    yearsExperience: profile?.yearsExperience ?? 0,
    salaryCurrency: profile?.salaryCurrency ?? "USD",
    citizenship: profile?.citizenship ?? "",
    workAuthorization: profile?.workAuthorization ?? "Authorized to work",
    authorizedCountries: profile?.authorizedCountries ?? [],
    unauthorizedCountries: profile?.unauthorizedCountries ?? [],
    sponsorshipNow: profile?.sponsorshipNow ?? "unknown",
    sponsorshipLater: profile?.sponsorshipLater ?? "unknown",
    willingToRelocate: profile?.willingToRelocate ?? "unknown",
    noticePeriod: profile?.noticePeriod ?? "",
    demographics: profile?.demographics ?? { ...DEFAULT_DEMOGRAPHICS },
    education: profile?.education ?? [],
    skills: profile?.skills ?? [],
    targetRoles: profile?.targetRoles ?? [],
    discoveryRules: profile?.discoveryRules ?? {
      targetRoles: [],
      excludedTitleKeywords: [],
      requiredSeniority: [],
      allowedRemotePolicies: [],
      targetLocations: [],
      minSalaryUsd: null,
      maxRequiredExperienceYears: null,
    },
  };
}

/** Editing years of experience prefills the experience limit, which Discovery can override. */
export function withYearsExperience(
  draft: UpdateProfileSettingsInput,
  yearsExperience: number,
): UpdateProfileSettingsInput {
  return {
    ...draft,
    yearsExperience,
    discoveryRules: {
      ...draft.discoveryRules,
      maxRequiredExperienceYears: defaultMaxRequiredExperienceYears(yearsExperience),
    },
  };
}

export function ProfileSettingsPage({
  draft,
  baseResume,
  supportingDocs,
  stories,
  onSaveProfile,
  onUploadSupportingDoc,
  onDeleteSupportingDoc,
  onCreateStory,
  onDeleteStory,
}: {
  draft: UpdateProfileSettingsInput;
  baseResume: KnowledgeDoc | null;
  supportingDocs: readonly KnowledgeDoc[];
  stories: readonly KnowledgeDoc[];
  onSaveProfile: (input: UpdateProfileSettingsInput) => void;
  onUploadSupportingDoc: (file: File) => void;
  onDeleteSupportingDoc: (id: string) => void;
  onCreateStory: (input: { title: string; content: string }) => void;
  onDeleteStory: (id: string) => void;
}) {
  const [storyTitle, setStoryTitle] = useState("");
  const [storyContent, setStoryContent] = useState("");
  const [showStoryForm, setShowStoryForm] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateField = <K extends keyof UpdateProfileSettingsInput>(
    key: K,
    value: UpdateProfileSettingsInput[K],
  ) => {
    onSaveProfile({ ...draft, [key]: value });
  };

  const updateDemographics = (patch: Partial<CandidateDemographics>) => {
    onSaveProfile({
      ...draft,
      demographics: {
        ...DEFAULT_DEMOGRAPHICS,
        ...draft.demographics,
        ...patch,
      },
    });
  };

  const [newEducation, setNewEducation] = useState<EducationEntry>();
  const savedEducation = draft.education ?? [];
  const education = newEducation ? [...savedEducation, newEducation] : savedEducation;
  const addEducation = () => {
    const next: EducationEntry = {
      id: `edu-${Date.now()}`,
      school: "",
      degree: "",
      field: "",
      startDate: "",
      endDate: "",
      gpa: "",
    };
    setNewEducation(next);
  };

  const updateEducation = (index: number, patch: Partial<EducationEntry>) => {
    const list = [...savedEducation];
    const current = education[index];
    if (!current) {
      return;
    }
    const updated = { ...current, ...patch };
    if (newEducation && current === newEducation) {
      if (!updated.school.trim()) return setNewEducation({ ...newEducation, ...patch });
      setNewEducation(undefined);
    }
    list[index] = updated;
    updateField("education", list);
  };

  const removeEducation = (index: number) => {
    if (education[index] === newEducation) return setNewEducation(undefined);
    const list = [...savedEducation];
    list.splice(index, 1);
    updateField("education", list);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onUploadSupportingDoc(file);
    }
    event.target.value = "";
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Single candidate profile used for deterministic filtering, resume tailoring, and autofill.
        </p>
      </div>

      <SettingsSection title="Contact & links">
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="settings-full-name" className="text-xs font-medium text-foreground">
              Full name
            </label>
            <Input
              id="settings-full-name"
              size="sm"
              value={draft.fullName}
              onChange={(event) => updateField("fullName", event.target.value)}
              placeholder="Jane Doe"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="settings-email" className="text-xs font-medium text-foreground">
              Email
            </label>
            <Input
              id="settings-email"
              type="email"
              size="sm"
              value={draft.email}
              onChange={(event) => updateField("email", event.target.value)}
              placeholder="jane@example.com"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="settings-phone" className="text-xs font-medium text-foreground">
              Phone
            </label>
            <Input
              id="settings-phone"
              size="sm"
              value={draft.phone ?? ""}
              onChange={(event) => updateField("phone", event.target.value)}
              placeholder="+1 (555) 123-4567"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="settings-location" className="text-xs font-medium text-foreground">
              Location
            </label>
            <Input
              id="settings-location"
              size="sm"
              value={draft.location}
              onChange={(event) => updateField("location", event.target.value)}
              placeholder="San Francisco, CA"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="settings-linkedin" className="text-xs font-medium text-foreground">
              LinkedIn
            </label>
            <Input
              id="settings-linkedin"
              size="sm"
              value={draft.linkedin ?? ""}
              onChange={(event) => updateField("linkedin", event.target.value)}
              placeholder="https://linkedin.com/in/..."
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="settings-github" className="text-xs font-medium text-foreground">
              GitHub
            </label>
            <Input
              id="settings-github"
              size="sm"
              value={draft.github ?? ""}
              onChange={(event) => updateField("github", event.target.value)}
              placeholder="https://github.com/..."
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="settings-website" className="text-xs font-medium text-foreground">
              Portfolio / Website
            </label>
            <Input
              id="settings-website"
              size="sm"
              value={draft.website ?? ""}
              onChange={(event) => updateField("website", event.target.value)}
              placeholder="https://yoursite.dev"
            />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Mailing address"
        description="Used for address fields on applications."
      >
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          {(
            [
              ["line1", "Street address"],
              ["line2", "Apartment, suite or unit"],
              ["city", "City"],
              ["region", "State or province"],
              ["postalCode", "ZIP or postal code"],
              ["country", "Country"],
              ["county", "County"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="space-y-1">
              <label
                htmlFor={`settings-address-${key}`}
                className="text-xs font-medium text-foreground"
              >
                {label}
              </label>
              <Input
                id={`settings-address-${key}`}
                size="sm"
                value={draft.address?.[key] ?? ""}
                onChange={(event) =>
                  updateField("address", {
                    line1: "",
                    line2: "",
                    city: "",
                    region: "",
                    postalCode: "",
                    country: "",
                    county: "",
                    ...draft.address,
                    [key]: event.target.value,
                  })
                }
              />
            </div>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection
        title="Experience, education & skills"
        action={
          <Button variant="ghost" size="sm" disabled={!!newEducation} onClick={addEducation}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add education
          </Button>
        }
      >
        <SettingsRow
          label="Years of experience"
          description="Used for ATS experience questions and seniority matching. Editing it also resets the experience limit in Job Discovery."
        >
          <Input
            type="number"
            min={0}
            max={65}
            size="sm"
            aria-label="Years of experience"
            value={String(draft.yearsExperience ?? 0)}
            onChange={(event) =>
              onSaveProfile(
                withYearsExperience(draft, Math.max(0, Number(event.target.value) || 0)),
              )
            }
            className="w-20"
          />
        </SettingsRow>

        <div className="p-4">
          <TagPillInput
            id="settings-skills"
            label="Skills"
            variant="default"
            compact
            values={draft.skills ?? []}
            placeholder="TypeScript, React, Distributed Systems..."
            onChange={(skills) => updateField("skills", skills)}
          />
        </div>

        {education.length > 0 ? (
          <div className="divide-y divide-border">
            {education.map((edu, index) => (
              <div key={edu.id} className="space-y-2.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Education #{index + 1}
                    {edu === newEducation ? " · Enter a school to save" : ""}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove education ${index + 1}`}
                    onClick={() => removeEducation(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Input
                    size="sm"
                    value={edu.school}
                    placeholder="University / School"
                    aria-label="School"
                    onChange={(event) => updateEducation(index, { school: event.target.value })}
                  />
                  <Input
                    size="sm"
                    value={edu.degree ?? ""}
                    placeholder="Degree (e.g. B.S.)"
                    aria-label="Degree"
                    onChange={(event) => updateEducation(index, { degree: event.target.value })}
                  />
                  <Input
                    size="sm"
                    value={edu.field ?? ""}
                    placeholder="Field of study"
                    aria-label="Field of study"
                    onChange={(event) => updateEducation(index, { field: event.target.value })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      size="sm"
                      value={edu.endDate ?? ""}
                      placeholder="Grad year"
                      aria-label="Graduation year"
                      onChange={(event) => updateEducation(index, { endDate: event.target.value })}
                    />
                    <Input
                      size="sm"
                      value={edu.gpa ?? ""}
                      placeholder="GPA"
                      aria-label="GPA"
                      onChange={(event) => updateEducation(index, { gpa: event.target.value })}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-4 py-3 text-xs text-muted-foreground">
            No education entries yet. Add your degree details for ATS autofill.
          </div>
        )}
      </SettingsSection>

      <SettingsSection title="Work authorization & logistics">
        <SettingsRow
          label="Conflict of interest"
          description="Do you have a potential conflict to disclose?"
        >
          <SettingsSelect
            ariaLabel="Conflict of interest"
            options={YES_NO_OPTIONS}
            value={draft.conflictOfInterest ?? "unknown"}
            onChange={(value) => updateField("conflictOfInterest", value as YesNoUnknown)}
          />
        </SettingsRow>
        <SettingsRow label="Citizenship / Passport country">
          <Input
            size="sm"
            aria-label="Citizenship / Passport country"
            value={draft.citizenship ?? ""}
            placeholder="e.g. Canada"
            onChange={(event) => updateField("citizenship", event.target.value)}
            className="w-60"
          />
        </SettingsRow>
        <SettingsRow label="Work authorization summary">
          <Input
            size="sm"
            aria-label="Work authorization summary"
            value={draft.workAuthorization}
            onChange={(event) => updateField("workAuthorization", event.target.value)}
            className="w-60"
          />
        </SettingsRow>
        <div className="space-y-4 p-4">
          <TagPillInput
            id="settings-auth-countries"
            label="Authorized countries"
            variant="default"
            compact
            values={draft.authorizedCountries ?? []}
            placeholder="United States, Canada..."
            onChange={(countries) => updateField("authorizedCountries", countries)}
          />
          <TagPillInput
            id="settings-unauth-countries"
            label="Not authorized to work in"
            variant="default"
            tone="gray"
            compact
            values={draft.unauthorizedCountries ?? []}
            placeholder="United Kingdom, Germany..."
            onChange={(countries) => updateField("unauthorizedCountries", countries)}
          />
        </div>
        <SettingsRow label="Requires sponsorship now">
          <SettingsSelect
            ariaLabel="Requires sponsorship now"
            value={draft.sponsorshipNow ?? "unknown"}
            options={YES_NO_OPTIONS}
            onChange={(value) => updateField("sponsorshipNow", value as YesNoUnknown)}
          />
        </SettingsRow>
        <SettingsRow label="Requires sponsorship in future">
          <SettingsSelect
            ariaLabel="Requires sponsorship in future"
            value={draft.sponsorshipLater ?? "unknown"}
            options={YES_NO_OPTIONS}
            onChange={(value) => updateField("sponsorshipLater", value as YesNoUnknown)}
          />
        </SettingsRow>
        <SettingsRow label="Willing to relocate">
          <SettingsSelect
            ariaLabel="Willing to relocate"
            value={draft.willingToRelocate ?? "unknown"}
            options={YES_NO_OPTIONS}
            onChange={(value) => updateField("willingToRelocate", value as YesNoUnknown)}
          />
        </SettingsRow>
        <SettingsRow label="Availability / Notice period">
          <Input
            size="sm"
            aria-label="Notice period"
            value={draft.noticePeriod ?? ""}
            placeholder="e.g. 2 weeks, Immediately"
            onChange={(event) => updateField("noticePeriod", event.target.value)}
            className="w-52"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Demographics & EEO"
        description="Optional defaults used to autofill voluntary EEO questions. Leave unset to decline on forms."
      >
        <SettingsRow label="Race / Ethnicity">
          <SettingsSelect
            ariaLabel="Race / Ethnicity"
            value={draft.demographics?.ethnicity ?? "unset"}
            options={EEO_ETHNICITY_OPTIONS}
            onChange={(value) => updateDemographics({ ethnicity: value as EeoEthnicity })}
          />
        </SettingsRow>
        <SettingsRow label="Gender">
          <SettingsSelect
            ariaLabel="Gender"
            value={draft.demographics?.gender ?? "unset"}
            options={EEO_GENDER_OPTIONS}
            onChange={(value) => updateDemographics({ gender: value as EeoGender })}
          />
        </SettingsRow>
        <SettingsRow label="Veteran status">
          <SettingsSelect
            ariaLabel="Veteran status"
            value={draft.demographics?.veteranStatus ?? "unset"}
            options={EEO_STATUS_OPTIONS}
            onChange={(value) => updateDemographics({ veteranStatus: value as EeoStatus })}
          />
        </SettingsRow>
        <SettingsRow label="Disability status">
          <SettingsSelect
            ariaLabel="Disability status"
            value={draft.demographics?.disabilityStatus ?? "unset"}
            options={EEO_STATUS_OPTIONS}
            onChange={(value) => updateDemographics({ disabilityStatus: value as EeoStatus })}
          />
        </SettingsRow>
        <SettingsRow label="LGBTQ+">
          <SettingsSelect
            ariaLabel="LGBTQ+"
            value={draft.demographics?.lgbtqStatus ?? "unset"}
            options={EEO_STATUS_OPTIONS}
            onChange={(value) => updateDemographics({ lgbtqStatus: value as EeoStatus })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Documents & reusable stories"
        description="Indexed in SQLite FTS5 for resume tailoring evidence and open-ended answers."
        action={
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.tex"
              className="hidden"
              onChange={handleFileChange}
            />
            <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload doc
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setShowStoryForm((prev) => !prev)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add story
            </Button>
          </div>
        }
      >
        <SettingsRow
          label="Base resume"
          description={baseResume ? baseResume.title : "No base resume uploaded yet."}
        >
          <Badge variant={baseResume ? "matched" : "secondary"}>
            {baseResume ? "Loaded" : "Missing"}
          </Badge>
        </SettingsRow>

        {showStoryForm ? (
          <div className="space-y-2.5 bg-muted/30 p-4">
            <Input
              size="sm"
              value={storyTitle}
              onChange={(event) => setStoryTitle(event.target.value)}
              placeholder="Story title (e.g. Scaled payments queue to 10k req/s)"
              aria-label="Story title"
            />
            <textarea
              rows={3}
              value={storyContent}
              onChange={(event) => setStoryContent(event.target.value)}
              placeholder="Describe the context, technical decisions, and measurable outcome..."
              aria-label="Story content"
              className="w-full rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-foreground placeholder:text-placeholder focus:border-ring focus:outline-none dark:bg-muted"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setShowStoryForm(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={storyTitle.trim().length === 0 || storyContent.trim().length === 0}
                onClick={() => {
                  onCreateStory({ title: storyTitle.trim(), content: storyContent.trim() });
                  setStoryTitle("");
                  setStoryContent("");
                  setShowStoryForm(false);
                }}
              >
                Add story
              </Button>
            </div>
          </div>
        ) : null}

        {supportingDocs.map((doc) => (
          <SettingsRow key={doc.id} label={doc.title} description="Supporting document">
            <div className="flex items-center gap-2">
              <FileText className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${doc.title}`}
                onClick={() => onDeleteSupportingDoc(doc.id)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </SettingsRow>
        ))}

        {stories.map((story) => (
          <SettingsRow key={story.id} label={story.title} description={story.content.slice(0, 110)}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete story ${story.title}`}
              onClick={() => onDeleteStory(story.id)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </SettingsRow>
        ))}
      </SettingsSection>
    </div>
  );
}

export function JobDiscoverySettingsPage({
  draft,
  settings,
  onSaveProfile,
  onUpdateSettings,
}: {
  draft: UpdateProfileSettingsInput;
  settings: AppSettings;
  onSaveProfile: (input: UpdateProfileSettingsInput) => void;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
}) {
  const capEnabled = settings.dailySubmissionCap !== null;
  const [dailyCap, setDailyCap] = useState(String(settings.dailySubmissionCap ?? 15));
  const [pollInterval, setPollInterval] = useState(String(settings.pollingIntervalMinutes));
  const [retentionDays, setRetentionDays] = useState(
    String(settings.deleteClosedPostingsAfterDays),
  );

  const rules = draft.discoveryRules ?? {
    targetRoles: [],
    excludedTitleKeywords: [],
    requiredSeniority: [],
    allowedRemotePolicies: [],
    targetLocations: [],
    minSalaryUsd: null,
    maxRequiredExperienceYears: null,
  };

  const updateRules = (patch: Partial<typeof rules>) => {
    onSaveProfile({
      ...draft,
      targetRoles: patch.targetRoles ?? draft.targetRoles,
      discoveryRules: {
        ...rules,
        ...patch,
      },
    });
  };

  const toggleRemotePolicy = (policy: RemotePolicyKind) => {
    const current = rules.allowedRemotePolicies ?? [];
    const next = current.includes(policy)
      ? current.filter((item) => item !== policy)
      : [...current, policy];
    updateRules({ allowedRemotePolicies: next });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Deterministic pass/skip filters evaluated before keyword extraction or resume tailoring.
        </p>
      </div>

      <SettingsSection title="Role & title filters">
        <div className="space-y-4 p-4">
          <TagPillInput
            id="discovery-target-roles"
            label="Target roles"
            variant="default"
            compact
            values={rules.targetRoles ?? []}
            placeholder="Software Engineer, Full Stack Engineer, Backend Engineer..."
            onChange={(targetRoles) => updateRules({ targetRoles })}
          />
          <TagPillInput
            id="discovery-excluded-keywords"
            label="Excluded title keywords"
            variant="default"
            tone="gray"
            compact
            values={rules.excludedTitleKeywords ?? []}
            placeholder="Manager, Director, Intern, Staff..."
            onChange={(excludedTitleKeywords) => updateRules({ excludedTitleKeywords })}
          />
          <TagPillInput
            id="discovery-seniority"
            label="Preferred seniority"
            variant="default"
            compact
            values={rules.requiredSeniority ?? []}
            placeholder="Mid-level, Senior..."
            onChange={(requiredSeniority) => updateRules({ requiredSeniority })}
          />
          <ExperienceLimitSlider
            maxYears={rules.maxRequiredExperienceYears ?? null}
            onChange={(maxRequiredExperienceYears) => updateRules({ maxRequiredExperienceYears })}
          />
        </div>
      </SettingsSection>

      <SettingsSection title="Location, remote & compensation">
        <SettingsRow label="Work arrangement" description="Leave all unselected to accept any.">
          <div className="flex items-center gap-1.5">
            {REMOTE_OPTIONS.map((option) => {
              const active = (rules.allowedRemotePolicies ?? []).includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleRemotePolicy(option.value)}
                  className={cn(
                    "cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </SettingsRow>

        <div className="p-4">
          <TagPillInput
            id="discovery-locations"
            label="Target locations"
            variant="default"
            compact
            values={rules.targetLocations ?? []}
            placeholder="San Francisco, New York, Remote US..."
            onChange={(targetLocations) => updateRules({ targetLocations })}
          />
        </div>

        <SettingsRow
          label="Minimum salary"
          description="Postings with lower published ranges are skipped."
        >
          <div className="flex items-center gap-2">
            <SettingsSelect
              ariaLabel="Salary currency"
              value={draft.salaryCurrency ?? "USD"}
              options={CURRENCY_OPTIONS}
              onChange={(value) =>
                onSaveProfile({ ...draft, salaryCurrency: value as SalaryCurrency })
              }
            />
            <Input
              type="number"
              min={0}
              step={5000}
              size="sm"
              aria-label="Minimum salary"
              placeholder="No minimum"
              value={
                rules.minSalaryUsd === null || rules.minSalaryUsd === undefined
                  ? ""
                  : String(rules.minSalaryUsd)
              }
              onChange={(event) => {
                const raw = event.target.value.trim();
                const parsed = raw.length === 0 ? null : Math.max(1, Math.round(Number(raw) || 0));
                updateRules({ minSalaryUsd: parsed });
              }}
              className="w-32"
            />
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Polling, retention & submission limits">
        <SettingsRow
          label="Polling interval (minutes)"
          description="How often Nightswatch checks active job boards."
        >
          <Input
            type="number"
            min={1}
            max={1440}
            size="sm"
            aria-label="Polling interval in minutes"
            value={pollInterval}
            onChange={(event) => {
              setPollInterval(event.target.value);
              onUpdateSettings({ pollingIntervalMinutes: Number(event.target.value) });
            }}
            className="w-24"
          />
        </SettingsRow>

        <SettingsRow
          label="Remove closed postings after N days"
          description="Closed postings you never worked on are deleted after this many days. Anything you applied to or worked on is kept."
        >
          <Input
            type="number"
            min={1}
            max={365}
            size="sm"
            aria-label="Remove closed postings after N days"
            value={retentionDays}
            onChange={(event) => {
              setRetentionDays(event.target.value);
              onUpdateSettings({ deleteClosedPostingsAfterDays: Number(event.target.value) });
            }}
            className="w-24"
          />
        </SettingsRow>

        <SettingsRow
          label="Daily submission cap"
          description="Stop automatic submissions once this daily limit is reached."
        >
          <div className="flex items-center gap-3">
            {capEnabled ? (
              <Input
                type="number"
                min={1}
                max={500}
                size="sm"
                aria-label="Daily submission cap"
                value={dailyCap}
                onChange={(event) => {
                  setDailyCap(event.target.value);
                  onUpdateSettings({ dailySubmissionCap: Number(event.target.value) });
                }}
                className="w-20"
              />
            ) : null}
            <SettingsToggle
              checked={capEnabled}
              ariaLabel="Enable daily submission cap"
              onChange={(enabled) =>
                onUpdateSettings({ dailySubmissionCap: enabled ? Number(dailyCap) : null })
              }
            />
          </div>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
