import {
  Bot,
  CalendarClock,
  CircleUser,
  Cpu,
  FlaskConical,
  Gauge,
  type LucideIcon,
  Plug,
  Telescope,
  User,
  Workflow,
} from "lucide-react";

/** Pages rendered by the settings canvas. */
export type SettingsPageId = "profile" | "discovery" | "providers" | "schedules" | "connections";

/** Every page the settings groups link to, including Usage and Evaluations, which have their own routes. */
export type SidebarPageId = SettingsPageId | "usage" | "evaluations";

export interface SettingsPageEntry {
  id: SidebarPageId;
  label: string;
  icon: LucideIcon;
  to: SettingsPagePath;
}

export interface SettingsPageGroup {
  id: "candidate" | "agents" | "automation";
  label: string;
  icon: LucideIcon;
  pages: readonly SettingsPageEntry[];
}

export const SETTINGS_PAGE_PATHS = {
  profile: "/candidate/profile",
  discovery: "/candidate/discovery",
  providers: "/agents/providers",
  usage: "/agents/usage",
  evaluations: "/agents/evaluations",
  schedules: "/automation/schedules",
  connections: "/automation/connections",
} as const satisfies Record<SidebarPageId, string>;

/** Hash on the Connections page that scrolls to and focuses the Linq section. */
export const LINQ_CONNECTION_HASH = "linq-connection";

export type SettingsPagePath = (typeof SETTINGS_PAGE_PATHS)[SidebarPageId];

/** Sidebar groups for the settings that live on their own pages, in sidebar order. */
export const SETTINGS_PAGE_GROUPS: readonly SettingsPageGroup[] = [
  {
    id: "candidate",
    label: "Candidate",
    icon: User,
    pages: [
      { id: "profile", label: "Profile", icon: CircleUser, to: SETTINGS_PAGE_PATHS.profile },
      {
        id: "discovery",
        label: "Job Discovery",
        icon: Telescope,
        to: SETTINGS_PAGE_PATHS.discovery,
      },
    ],
  },
  {
    id: "agents",
    label: "Agents",
    icon: Bot,
    pages: [
      { id: "providers", label: "Providers", icon: Cpu, to: SETTINGS_PAGE_PATHS.providers },
      { id: "usage", label: "Usage", icon: Gauge, to: SETTINGS_PAGE_PATHS.usage },
      {
        id: "evaluations",
        label: "Evaluations",
        icon: FlaskConical,
        to: SETTINGS_PAGE_PATHS.evaluations,
      },
    ],
  },
  {
    id: "automation",
    label: "Automation",
    icon: Workflow,
    pages: [
      {
        id: "schedules",
        label: "Schedules & Night Mode",
        icon: CalendarClock,
        to: SETTINGS_PAGE_PATHS.schedules,
      },
      { id: "connections", label: "Connections", icon: Plug, to: SETTINGS_PAGE_PATHS.connections },
    ],
  },
];

export function findSettingsPage(id: SettingsPageId) {
  for (const group of SETTINGS_PAGE_GROUPS) {
    const page = group.pages.find((entry) => entry.id === id);
    if (page) return { group, page };
  }
  throw new Error(`Unknown settings page ${id}`);
}
