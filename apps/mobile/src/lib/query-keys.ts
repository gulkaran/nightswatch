export const mobileQueryKeys = {
  health: ["mobile", "health"] as const,
  mobileStatus: ["mobile", "status"] as const,
  missionControl: ["mobile", "mission-control"] as const,
  applicationsRoot: ["mobile", "application"] as const,
  application: (id: string) => ["mobile", "application", id] as const,
  settings: ["mobile", "settings"] as const,
  gmail: ["mobile", "gmail"] as const,
} as const;

export const queryKeys = mobileQueryKeys;
