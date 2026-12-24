import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { cn } from "@/lib/cn";

export type ConnectionBrand = "gmail" | "imessage" | "logo_dev";

export const IMESSAGE_BUBBLE_PATH =
  "M32 14c-11.6 0-21 7.6-21 17 0 5.6 3.4 10.6 8.6 13.7-.5 2.6-1.9 5-3.9 6.8 3.9-.2 7.4-1.7 10-4 2 .4 4.1.7 6.3.7 11.6 0 21-7.6 21-17S43.6 14 32 14z";

/** Brand mark shown beside each connection's heading. */
export function ConnectionIcon({
  brand,
  className,
}: {
  brand: ConnectionBrand;
  className?: string;
}) {
  const size = cn("h-4 w-4 shrink-0", className);

  if (brand === "gmail") {
    return (
      <svg viewBox="52 42 88 66" role="img" aria-label="Gmail" className={size}>
        <path fill="#4285f4" d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6" />
        <path fill="#34a853" d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15" />
        <path fill="#fbbc04" d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2" />
        <path fill="#ea4335" d="M72 74V48l24 18 24-18v26L96 92" />
        <path fill="#c5221f" d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2" />
      </svg>
    );
  }

  if (brand === "imessage") {
    return (
      <svg viewBox="0 0 64 64" role="img" aria-label="iMessage" className={size}>
        <rect width="64" height="64" rx="14" fill="#34c759" />
        <path fill="#fff" d={IMESSAGE_BUBBLE_PATH} />
      </svg>
    );
  }

  return <CompanyAvatar company="logo.dev" postingUrl="https://www.logo.dev" className={size} />;
}
