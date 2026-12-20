import { Bot, type LucideIcon, User, Workflow } from "lucide-react";

export type SettingsPageId =
  | "profile"
  | "discovery"
  | "providers"
  | "model_routing"
  | "prompts"
  | "schedules"
  | "connections";

export interface SettingsPageEntry {
  id: SettingsPageId;
  label: string;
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
  model_routing: "/agents/model-routing",
  prompts: "/agents/prompts",
  schedules: "/automation/schedules",
  connections: "/automation/connections",
} as const satisfies Record<SettingsPageId, string>;

/** Hash on the Connections page that scrolls to and focuses the Linq section. */
export const LINQ_CONNECTION_HASH = "linq-connection";

export type SettingsPagePath = (typeof SETTINGS_PAGE_PATHS)[SettingsPageId];

/** Sidebar groups for the settings that live on their own pages, in sidebar order. */
export const SETTINGS_PAGE_GROUPS: readonly SettingsPageGroup[] = [
  {
    id: "candidate",
    label: "Candidate",
    icon: User,
    pages: [
      { id: "profile", label: "Profile", to: SETTINGS_PAGE_PATHS.profile },
      { id: "discovery", label: "Job Discovery", to: SETTINGS_PAGE_PATHS.discovery },
    ],
  },
  {
    id: "agents",
    label: "Agents",
    icon: Bot,
    pages: [
      { id: "providers", label: "Providers", to: SETTINGS_PAGE_PATHS.providers },
      { id: "model_routing", label: "Model Routing", to: SETTINGS_PAGE_PATHS.model_routing },
      { id: "prompts", label: "Prompts", to: SETTINGS_PAGE_PATHS.prompts },
    ],
  },
  {
    id: "automation",
    label: "Automation",
    icon: Workflow,
    pages: [
      { id: "schedules", label: "Schedules & Night Mode", to: SETTINGS_PAGE_PATHS.schedules },
      { id: "connections", label: "Connections", to: SETTINGS_PAGE_PATHS.connections },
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
