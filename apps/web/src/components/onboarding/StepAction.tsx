import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ArrowRight, Loader2 } from "lucide-react";

/** The one button that moves setup forward, centered under every step. */
export function StepAction({
  icon = "none",
  busy = false,
  children,
  ...props
}: Omit<ButtonProps, "className" | "variant" | "size"> & {
  icon?: "arrow" | "none";
  /** Disables the button and shows a spinner while the step's work runs. */
  busy?: boolean;
}) {
  return (
    <Button
      {...props}
      disabled={busy || props.disabled}
      className={cn(
        "group h-10 min-w-44 rounded-xl px-6 shadow-md inset-shadow-control-highlight transition-[background-color,box-shadow,scale] duration-150 hover:shadow-lg",
        busy && "disabled:opacity-70",
      )}
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : null}
      {children}
      {icon === "arrow" && !busy ? (
        <ArrowRight
          className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden="true"
        />
      ) : null}
    </Button>
  );
}
