import { SocialIcon, type SocialNetwork } from "@/components/brand/SocialIcon";
import { STEP_CARD_CLASS } from "@/components/onboarding/step-card";
import type { ProfileFormState } from "@/components/onboarding/types";
import { SettingsField } from "@/components/settings/SettingsPrimitives";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { Globe } from "lucide-react";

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

const FIELD_GROUPS: readonly { title: string; fields: readonly InfoField[] }[] = [
  {
    title: "Contact",
    fields: [
      { key: "fullName", label: "Full name", placeholder: "Alex Rivera", type: "text" },
      { key: "email", label: "Email", placeholder: "alex@example.com", type: "email" },
      { key: "phone", label: "Phone", placeholder: "+1 (415) 555-0199", type: "tel" },
      { key: "location", label: "Current location", placeholder: "Toronto, ON", type: "text" },
    ],
  },
  {
    title: "Links",
    fields: [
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
    ],
  },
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
    <div className={cn(STEP_CARD_CLASS, "divide-y divide-border p-4")}>
      {FIELD_GROUPS.map(({ title, fields }) => (
        <section key={title} aria-label={title} className="py-3.5 first:pt-0 last:pb-0">
          <h2 className="mb-2.5 text-sm font-semibold text-foreground">{title}</h2>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
            {fields.map(({ key, label, placeholder, type, network }) => (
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
          </div>
        </section>
      ))}
    </div>
  );
}
