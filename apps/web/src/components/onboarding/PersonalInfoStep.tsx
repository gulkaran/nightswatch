import { SocialIcon, type SocialNetwork } from "@/components/brand/SocialIcon";
import type { ProfileFormState } from "@/components/onboarding/types";
import { SettingsField, SettingsFieldGrid } from "@/components/settings/SettingsPrimitives";
import { Input } from "@/components/ui/input";
import { Globe } from "lucide-react";

type ContactKey =
  | "fullName"
  | "email"
  | "phone"
  | "location"
  | "linkedin"
  | "github"
  | "twitter"
  | "website";

const CONTACT_FIELDS: readonly {
  key: ContactKey;
  label: string;
  placeholder: string;
  type: "text" | "email" | "tel" | "url";
  network?: SocialNetwork;
}[] = [
  { key: "fullName", label: "Full name", placeholder: "Alex Rivera", type: "text" },
  { key: "email", label: "Email", placeholder: "alex@example.com", type: "email" },
  { key: "phone", label: "Phone", placeholder: "+1 (415) 555-0199", type: "tel" },
  { key: "location", label: "Current location", placeholder: "Toronto, ON", type: "text" },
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
  { key: "website", label: "Website / Portfolio", placeholder: "https://...", type: "url" },
];

/** Contact details, laid out like Settings > Profile so onboarding and settings read the same. */
export function PersonalInfoStep({
  form,
  onChange,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
}) {
  return (
    <SettingsFieldGrid>
      {CONTACT_FIELDS.map(({ key, label, placeholder, type, network }) => (
        <SettingsField
          key={key}
          label={label}
          htmlFor={`onboard-${key}`}
          icon={
            network ? (
              <SocialIcon network={network} />
            ) : key === "website" ? (
              <Globe className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            ) : undefined
          }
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
    </SettingsFieldGrid>
  );
}
