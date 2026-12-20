import type { ProfileFormState } from "@/components/onboarding/types";
import { Input } from "@/components/ui/input";

export function PersonalInfoStep({
  form,
  onChange,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
}) {
  return (
    <div className="rounded-xl context-glass p-6">
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="onboard-full-name" className="block text-sm font-medium text-foreground">
            Full name
          </label>
          <Input
            id="onboard-full-name"
            variant="glass"
            size="lg"
            value={form.fullName}
            onChange={(event) => onChange({ fullName: event.target.value })}
            placeholder="Alex Rivera"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-email" className="block text-sm font-medium text-foreground">
            Email
          </label>
          <Input
            id="onboard-email"
            type="email"
            variant="glass"
            size="lg"
            value={form.email}
            onChange={(event) => onChange({ email: event.target.value })}
            placeholder="alex@example.com"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-phone" className="block text-sm font-medium text-foreground">
            Phone
          </label>
          <Input
            id="onboard-phone"
            type="tel"
            variant="glass"
            size="lg"
            value={form.phone}
            onChange={(event) => onChange({ phone: event.target.value })}
            placeholder="+1 (415) 555-0199"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-location" className="block text-sm font-medium text-foreground">
            Current location
          </label>
          <Input
            id="onboard-location"
            variant="glass"
            size="lg"
            value={form.location}
            onChange={(event) => onChange({ location: event.target.value })}
            placeholder="Toronto, ON"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-linkedin" className="block text-sm font-medium text-foreground">
            LinkedIn
          </label>
          <Input
            id="onboard-linkedin"
            type="url"
            variant="glass"
            size="lg"
            value={form.linkedin}
            onChange={(event) => onChange({ linkedin: event.target.value })}
            placeholder="https://linkedin.com/in/..."
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-github" className="block text-sm font-medium text-foreground">
            GitHub
          </label>
          <Input
            id="onboard-github"
            type="url"
            variant="glass"
            size="lg"
            value={form.github}
            onChange={(event) => onChange({ github: event.target.value })}
            placeholder="https://github.com/..."
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-twitter" className="block text-sm font-medium text-foreground">
            X
          </label>
          <Input
            id="onboard-twitter"
            type="url"
            variant="glass"
            size="lg"
            value={form.twitter}
            onChange={(event) => onChange({ twitter: event.target.value })}
            placeholder="https://x.com/..."
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-website" className="block text-sm font-medium text-foreground">
            Website / Portfolio
          </label>
          <Input
            id="onboard-website"
            type="url"
            variant="glass"
            size="lg"
            value={form.website}
            onChange={(event) => onChange({ website: event.target.value })}
            placeholder="https://..."
          />
        </div>
      </div>
    </div>
  );
}
