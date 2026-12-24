import { SocialIcon, type SocialNetwork } from "@/components/brand/SocialIcon";
import { STEP_CARD_CLASS } from "@/components/onboarding/step-card";
import type { ProfileFormState } from "@/components/onboarding/types";
import { SettingsField } from "@/components/settings/SettingsPrimitives";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { Contact } from "lucide-react";

interface InfoField {
  key: keyof Pick<
    ProfileFormState,
    "fullName" | "email" | "phone" | "location" | "linkedin" | "github" | "twitter" | "website"
  >;
  label: string;
  placeholder: string;
  type: "text" | "email" | "tel" | "url";
  network?: SocialNetwork;
}

const FIELDS: readonly InfoField[] = [
  { key: "fullName", label: "Full name", placeholder: "Alex Rivera", type: "text" },
  { key: "email", label: "Email", placeholder: "alex@example.com", type: "email" },
  { key: "phone", label: "Phone", placeholder: "+1 (415) 555-0199", type: "tel" },
  { key: "location", label: "Location", placeholder: "Toronto, ON", type: "text" },
  {
    key: "linkedin",
    label: "LinkedIn",
    placeholder: "https://linkedin.com/in/...",
    type: "url",
    network: "linkedin",
  },
  {
    key: "github",
    label: "GitHub",
    placeholder: "https://github.com/...",
    type: "url",
    network: "github",
  },
  { key: "twitter", label: "X", placeholder: "https://x.com/...", type: "url", network: "x" },
  { key: "website", label: "Portfolio / Website", placeholder: "https://...", type: "url" },
];

/** The contact details and links the agents filled in, ready to edit. */
export function PersonalInfoStep({
  form,
  onChange,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
}) {
  return (
    <section aria-label="Contact & links" className={cn(STEP_CARD_CLASS, "space-y-3 p-4")}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Contact className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        Contact & links
      </h2>
      <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
        {FIELDS.map(({ key, label, placeholder, type, network }) => (
          <SettingsField
            key={key}
            label={label}
            htmlFor={`onboard-${key}`}
            icon={network ? <SocialIcon network={network} /> : undefined}
          >
            <Input
              id={`onboard-${key}`}
              type={type}
              variant="subtle"
              size="lg"
              value={form[key]}
              onChange={(event) => onChange({ [key]: event.target.value })}
              placeholder={placeholder}
            />
          </SettingsField>
        ))}
      </div>
    </section>
  );
}
