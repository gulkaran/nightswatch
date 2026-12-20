import { SocialIcon, type SocialNetwork } from "@/components/brand/SocialIcon";
import { DiscoveryPresets } from "@/components/onboarding/DiscoveryPresets";
import { ExperienceLimitSlider } from "@/components/onboarding/ExperienceLimitSlider";
import { TagPillInput } from "@/components/onboarding/TagPillInput";
import {
  Attachment,
  AttachmentIcon,
  AttachmentInfo,
  AttachmentMeta,
  AttachmentName,
  AttachmentRemove,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
import {
  BadgeCheck,
  Briefcase,
  Contact,
  Files,
  GraduationCap,
  Mail,
  MapPin,
  Plus,
  Target,
  Timer,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import {
  SettingsField,
  SettingsFieldGrid,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsToggle,
} from "./SettingsPrimitives";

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
    twitter: profile?.twitter ?? "",
    website: profile?.website ?? "",
    summary: profile?.summary ?? "",
    yearsExperience: profile?.yearsExperience ?? 0,
    salaryCurrency: profile?.salaryCurrency ?? "USD",
    citizenship: profile?.citizenship ?? "",
    workAuthorization: profile?.workAuthorization ?? "unknown",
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
    for (const file of Array.from(event.target.files ?? [])) {
      onUploadSupportingDoc(file);
    }
    event.target.value = "";
  };

  const contactFields: readonly {
    key: "fullName" | "email" | "phone" | "location" | "linkedin" | "github" | "twitter";
    label: string;
    placeholder: string;
    network?: SocialNetwork;
  }[] = [
    { key: "fullName", label: "Full name", placeholder: "Jane Doe" },
    { key: "email", label: "Email", placeholder: "jane@example.com" },
    { key: "phone", label: "Phone", placeholder: "+1 (555) 123-4567" },
    { key: "location", label: "Location", placeholder: "San Francisco, CA" },
    {
      key: "linkedin",
      label: "LinkedIn",
      placeholder: "https://linkedin.com/in/...",
      network: "linkedin",
    },
    { key: "github", label: "GitHub", placeholder: "https://github.com/...", network: "github" },
    { key: "twitter", label: "X", placeholder: "https://x.com/...", network: "x" },
  ];

  return (
    <div className="space-y-4">
      <SettingsSection
        title="Contact & links"
        icon={<Contact className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsFieldGrid>
          {contactFields.map(({ key, label, placeholder, network }) => (
            <SettingsField
              key={key}
              label={label}
              icon={network ? <SocialIcon network={network} /> : undefined}
              htmlFor={`settings-${key}`}
            >
              <Input
                id={`settings-${key}`}
                variant="subtle"
                type={key === "email" ? "email" : "text"}
                value={draft[key] ?? ""}
                onChange={(event) => updateField(key, event.target.value)}
                placeholder={placeholder}
              />
            </SettingsField>
          ))}
          <SettingsField label="Portfolio / Website" htmlFor="settings-website">
            <Input
              id="settings-website"
              variant="subtle"
              value={draft.website ?? ""}
              onChange={(event) => updateField("website", event.target.value)}
              placeholder="https://yoursite.dev"
            />
          </SettingsField>
        </SettingsFieldGrid>
      </SettingsSection>

      <SettingsSection
        title="Mailing address"
        icon={<Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsFieldGrid>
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
            <SettingsField key={key} label={label} htmlFor={`settings-address-${key}`}>
              <Input
                id={`settings-address-${key}`}
                variant="subtle"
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
            </SettingsField>
          ))}
        </SettingsFieldGrid>
      </SettingsSection>

      <SettingsSection
        title="Experience & skills"
        icon={<Briefcase className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsRow label="Years of experience">
          <Input
            type="number"
            min={0}
            max={65}
            variant="subtle"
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
        <div className="py-1">
          <TagPillInput
            id="settings-skills"
            label="Skills"
            variant="subtle"
            compact
            values={draft.skills ?? []}
            placeholder="TypeScript, React, Distributed Systems..."
            onChange={(skills) => updateField("skills", skills)}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Education"
        icon={<GraduationCap className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
        action={
          <Button variant="ghost" size="sm" disabled={!!newEducation} onClick={addEducation}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </Button>
        }
      >
        {education.map((edu, index) => (
          <div key={edu.id} className="group/education flex items-start gap-2 py-1">
            <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                variant="subtle"
                value={edu.school}
                placeholder="School"
                aria-label="School"
                onChange={(event) => updateEducation(index, { school: event.target.value })}
              />
              <Input
                variant="subtle"
                value={edu.degree ?? ""}
                placeholder="Degree"
                aria-label="Degree"
                onChange={(event) => updateEducation(index, { degree: event.target.value })}
              />
              <Input
                variant="subtle"
                value={edu.field ?? ""}
                placeholder="Field of study"
                aria-label="Field of study"
                onChange={(event) => updateEducation(index, { field: event.target.value })}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  variant="subtle"
                  value={edu.endDate ?? ""}
                  placeholder="Grad year"
                  aria-label="Graduation year"
                  onChange={(event) => updateEducation(index, { endDate: event.target.value })}
                />
                <Input
                  variant="subtle"
                  value={edu.gpa ?? ""}
                  placeholder="GPA"
                  aria-label="GPA"
                  onChange={(event) => updateEducation(index, { gpa: event.target.value })}
                />
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove education ${index + 1}`}
              onClick={() => removeEducation(index)}
              className="mt-0.5"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        ))}
      </SettingsSection>

      <SettingsSection
        title="Work authorization & logistics"
        icon={<BadgeCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsRow label="Conflict of interest">
          <SettingsSelect
            ariaLabel="Conflict of interest"
            options={YES_NO_OPTIONS}
            value={draft.conflictOfInterest ?? "unknown"}
            onChange={(value) => updateField("conflictOfInterest", value as YesNoUnknown)}
          />
        </SettingsRow>
        <SettingsRow label="Citizenship / Passport country">
          <Input
            variant="subtle"
            aria-label="Citizenship / Passport country"
            value={draft.citizenship ?? ""}
            placeholder="Canada"
            onChange={(event) => updateField("citizenship", event.target.value)}
            className="w-60"
          />
        </SettingsRow>
        <SettingsRow label="Authorized to work">
          <SettingsSelect
            ariaLabel="Authorized to work"
            value={draft.workAuthorization ?? "unknown"}
            options={YES_NO_OPTIONS}
            onChange={(value) => updateField("workAuthorization", value as YesNoUnknown)}
          />
        </SettingsRow>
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
        <SettingsRow label="Notice period">
          <Input
            variant="subtle"
            aria-label="Notice period"
            value={draft.noticePeriod ?? ""}
            placeholder="2 weeks"
            onChange={(event) => updateField("noticePeriod", event.target.value)}
            className="w-60"
          />
        </SettingsRow>
        <div className="space-y-4 py-1">
          <TagPillInput
            id="settings-auth-countries"
            label="Authorized countries"
            variant="subtle"
            compact
            values={draft.authorizedCountries ?? []}
            placeholder="United States, Canada..."
            onChange={(countries) => updateField("authorizedCountries", countries)}
          />
          <TagPillInput
            id="settings-unauth-countries"
            label="Not authorized to work in"
            variant="subtle"
            tone="gray"
            compact
            values={draft.unauthorizedCountries ?? []}
            placeholder="United Kingdom, Germany..."
            onChange={(countries) => updateField("unauthorizedCountries", countries)}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Demographics"
        icon={<Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsRow label="Are you Hispanic/Latino?">
          <SettingsSelect
            ariaLabel="Are you Hispanic/Latino?"
            value={draft.demographics?.hispanicLatino ?? "unset"}
            options={EEO_STATUS_OPTIONS}
            onChange={(value) => updateDemographics({ hispanicLatino: value as EeoStatus })}
          />
        </SettingsRow>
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
        title="Documents & stories"
        icon={<Files className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
        action={
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.tex"
              className="hidden"
              onChange={handleFileChange}
            />
            <Button variant="ghost" size="sm" onClick={() => fileInputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowStoryForm((prev) => !prev)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Story
            </Button>
          </>
        }
      >
        {showStoryForm ? (
          <div className="space-y-2 py-1">
            <Input
              variant="subtle"
              value={storyTitle}
              onChange={(event) => setStoryTitle(event.target.value)}
              placeholder="Scaled payments queue to 10k req/s"
              aria-label="Story title"
            />
            <Textarea
              variant="subtle"
              rows={4}
              value={storyContent}
              onChange={(event) => setStoryContent(event.target.value)}
              placeholder="Context, decisions, and the measurable outcome"
              aria-label="Story content"
            />
            <div className="flex justify-end gap-1.5">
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

        <ul
          aria-label="Documents and stories"
          className="grid grid-cols-1 gap-2.5 py-1 sm:grid-cols-2"
        >
          {baseResume ? (
            <li className="min-w-0">
              <Attachment className="flex w-full">
                <AttachmentIcon filename={baseResume.title} kind="tex" />
                <AttachmentInfo>
                  <AttachmentName title={baseResume.title}>{baseResume.title}</AttachmentName>
                  <AttachmentMeta>Base resume</AttachmentMeta>
                </AttachmentInfo>
              </Attachment>
            </li>
          ) : null}
          {supportingDocs.map((doc) => (
            <li key={doc.id} className="min-w-0">
              <Attachment className="flex w-full">
                <AttachmentIcon filename={doc.title} />
                <AttachmentInfo>
                  <AttachmentName title={doc.title}>{doc.title}</AttachmentName>
                  <AttachmentMeta>{`${doc.content.length.toLocaleString()} chars`}</AttachmentMeta>
                </AttachmentInfo>
                <AttachmentRemove
                  aria-label={`Remove ${doc.title}`}
                  onClick={() => onDeleteSupportingDoc(doc.id)}
                />
              </Attachment>
            </li>
          ))}
          {stories.map((story) => (
            <li key={story.id} className="min-w-0">
              <Attachment className="flex w-full" title={story.content}>
                <AttachmentIcon filename={story.title} kind="markdown" />
                <AttachmentInfo>
                  <AttachmentName title={story.title}>{story.title}</AttachmentName>
                  <AttachmentMeta>Story</AttachmentMeta>
                </AttachmentInfo>
                <AttachmentRemove
                  aria-label={`Delete story ${story.title}`}
                  onClick={() => onDeleteStory(story.id)}
                />
              </Attachment>
            </li>
          ))}
        </ul>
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
    <div className="space-y-4">
      <SettingsSection
        title="Roles"
        icon={<Target className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <div className="space-y-4 py-1">
          <DiscoveryPresets
            compact
            targetRoles={rules.targetRoles ?? []}
            excludedTitleKeywords={rules.excludedTitleKeywords ?? []}
            maxRequiredExperienceYears={rules.maxRequiredExperienceYears ?? null}
            onApply={(next) =>
              updateRules({
                targetRoles: next.targetRoles,
                excludedTitleKeywords: next.excludedTitleKeywords,
                maxRequiredExperienceYears: next.maxRequiredExperienceYears,
              })
            }
            onSelectCustom={() => document.getElementById("discovery-target-roles")?.focus()}
          />
          <TagPillInput
            id="discovery-target-roles"
            label="Target roles"
            variant="subtle"
            compact
            values={rules.targetRoles ?? []}
            placeholder="Software Engineer, Product Designer, Product Manager..."
            onChange={(targetRoles) => updateRules({ targetRoles })}
          />
          <TagPillInput
            id="discovery-excluded-keywords"
            label="Excluded title keywords"
            variant="subtle"
            tone="gray"
            compact
            values={rules.excludedTitleKeywords ?? []}
            placeholder="Manager, Director, Intern, Staff..."
            onChange={(excludedTitleKeywords) => updateRules({ excludedTitleKeywords })}
          />
          <ExperienceLimitSlider
            maxYears={rules.maxRequiredExperienceYears ?? null}
            onChange={(maxRequiredExperienceYears) => updateRules({ maxRequiredExperienceYears })}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Location & pay"
        icon={<MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsRow label="Work arrangement">
          <div className="flex items-center gap-1">
            {REMOTE_OPTIONS.map((option) => {
              const active = (rules.allowedRemotePolicies ?? []).includes(option.value);
              return (
                <Button
                  key={option.value}
                  variant="ghost"
                  size="sm"
                  aria-pressed={active}
                  onClick={() => toggleRemotePolicy(option.value)}
                  className={cn(active && "bg-accent text-foreground")}
                >
                  {option.label}
                </Button>
              );
            })}
          </div>
        </SettingsRow>

        <div className="py-1">
          <TagPillInput
            id="discovery-locations"
            label="Target locations"
            variant="subtle"
            compact
            values={rules.targetLocations ?? []}
            placeholder="San Francisco, New York, Remote US..."
            onChange={(targetLocations) => updateRules({ targetLocations })}
          />
        </div>

        <SettingsRow label="Minimum salary">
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
              variant="subtle"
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

      <SettingsSection
        title="Polling & limits"
        icon={<Timer className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      >
        <SettingsRow label="Poll every (minutes)">
          <Input
            type="number"
            min={1}
            max={1440}
            variant="subtle"
            aria-label="Polling interval in minutes"
            value={pollInterval}
            onChange={(event) => {
              setPollInterval(event.target.value);
              onUpdateSettings({ pollingIntervalMinutes: Number(event.target.value) });
            }}
            className="w-24"
          />
        </SettingsRow>

        <SettingsRow label="Delete closed postings after (days)">
          <Input
            type="number"
            min={1}
            max={365}
            variant="subtle"
            aria-label="Remove closed postings after N days"
            value={retentionDays}
            onChange={(event) => {
              setRetentionDays(event.target.value);
              onUpdateSettings({ deleteClosedPostingsAfterDays: Number(event.target.value) });
            }}
            className="w-24"
          />
        </SettingsRow>

        <SettingsRow label="Daily submission cap">
          <div className="flex items-center gap-3">
            {capEnabled ? (
              <Input
                type="number"
                min={1}
                max={500}
                variant="subtle"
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
