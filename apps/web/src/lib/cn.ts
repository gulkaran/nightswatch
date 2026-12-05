import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Register dense typography tokens so tailwind-merge treats text-2xs / text-3xs
// as font sizes rather than text colors.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ["2xs", "3xs"] },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
