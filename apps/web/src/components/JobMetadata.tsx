import { Banknote, Building2, MapPin } from "lucide-react";

const fields = [
  ["company", Building2],
  ["location", MapPin],
  ["salaryRange", Banknote],
] as const;

export function JobMetadata(props: {
  company?: string;
  location: string | null;
  salaryRange: string | null;
  truncate?: boolean;
}) {
  return fields.map(([field, Icon]) => {
    const value = props[field]?.trim();
    if (!value) return null;

    return (
      <span key={field} className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className={props.truncate ? "truncate" : "min-w-0 break-words"}>{value}</span>
      </span>
    );
  });
}
