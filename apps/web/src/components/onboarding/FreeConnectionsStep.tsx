import { ConnectionIcon, IMESSAGE_BUBBLE_PATH } from "@/components/brand/ConnectionIcon";
import { APP_TILE_SURFACE_CLASS } from "@/components/onboarding/app-tile";
import { cn } from "@/lib/cn";
import { type ReactNode, useId } from "react";

function MessagesBubble() {
  const gradientId = useId();
  return (
    <svg viewBox="11 11.75 42 42" aria-hidden="true" className="h-10 w-10">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6eea7c" />
          <stop offset="1" stopColor="#34c759" />
        </linearGradient>
      </defs>
      <path fill={`url(#${gradientId})`} d={IMESSAGE_BUBBLE_PATH} />
    </svg>
  );
}

function LogoDevMark() {
  return (
    <svg
      viewBox="0 0 377 377"
      fill="currentColor"
      aria-hidden="true"
      className="h-9 w-9 text-foreground"
    >
      <path d="M355.884 233.53L200.743 345.634L195.121 349.432C186.68 355.135 175.296 349.087 175.296 338.9V21.7329C175.296 11.3299 163.481 5.33288 155.084 11.4729L5.208 121.062C1.935 123.455 0 127.267 0 131.322V354.473C0 361.493 5.69 367.183 12.71 367.183H363.328C370.348 367.183 376.038 361.493 376.038 354.473V243.832C376.038 233.462 364.289 227.457 355.884 233.53Z" />
      <path d="M298.29 172.44C331.721 172.44 358.822 145.339 358.822 111.908C358.822 78.4771 331.721 51.376 298.29 51.376C264.859 51.376 237.758 78.4771 237.758 111.908C237.758 145.339 264.859 172.44 298.29 172.44Z" />
    </svg>
  );
}

const CONNECTIONS: readonly {
  id: string;
  icon: ReactNode;
  lead: string;
  detail: string;
  revealDelayMs: number;
}[] = [
  {
    id: "imessage",
    icon: <MessagesBubble />,
    lead: "Your own iMessage AI assistant.",
    detail: "Text it anytime to ask about applications or check status.",
    revealDelayMs: 120,
  },
  {
    id: "gmail",
    icon: <ConnectionIcon brand="gmail" className="h-10 w-10" />,
    lead: "Automatic inbox tracking with Gmail.",
    detail: "See confirmations, interviews, and rejections as they arrive.",
    revealDelayMs: 620,
  },
  {
    id: "logo-dev",
    icon: <LogoDevMark />,
    lead: "Crisp company logos with logo.dev.",
    detail: "Upgrade every company avatar across your board for free.",
    revealDelayMs: 1120,
  },
];

export function FreeConnectionsStep() {
  return (
    <ul aria-label="Free connections" className="mx-auto max-w-xl space-y-5">
      {CONNECTIONS.map(({ id, icon, lead, detail, revealDelayMs }) => (
        <li
          key={id}
          className="connection-showcase-enter flex items-center gap-5"
          style={{ animationDelay: `${revealDelayMs}ms` }}
        >
          <div
            aria-hidden="true"
            className={cn(APP_TILE_SURFACE_CLASS, "h-[76px] w-[76px] rounded-[22px]")}
          >
            {icon}
          </div>
          <p className="text-lg leading-snug tracking-tight text-muted-foreground sm:text-[19px]">
            <strong className="font-semibold text-foreground">{lead}</strong> {detail}
          </p>
        </li>
      ))}
    </ul>
  );
}
