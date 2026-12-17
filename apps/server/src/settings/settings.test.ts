import os from "node:os";
import path from "node:path";
import {
  AppSettingsSchema,
  ConnectionSecretsResponseSchema,
  MissionControlResponseSchema,
  type SeedScenario,
  SettingsResponseSchema,
  type SseEvent,
  UpdateProfileSettingsResponseSchema,
} from "@nightswatch/shared";
import { describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../config.js";
import { insertPostingWithDescription } from "../db/posting-storage.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";

function createTestServer(scenario: SeedScenario = "manual-review") {
  const handle = openTestDatabase();
  seedTestScenario(handle.db, handle.sqlite, scenario);
  const eventBus = new EventBus();
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir: path.join(os.tmpdir(), "nightswatch-settings-test"),
    checkpointsDir: path.join(os.tmpdir(), "nightswatch-settings-test", "checkpoints"),
    dbPath: ":memory:",
    webDistDir: path.join(os.tmpdir(), "nightswatch-web-dist-missing"),
    extensionId: null,
    submitUrlRewrites: [],
    auth: { mode: "local" },
  };
  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    providerWhichImpl: () => null,
  });
  return { app, handle, eventBus };
}

describe("Settings HTTP API", () => {
  it("loads defaults and persists app settings, model routes, prompts, profile, and stories", async () => {
    const { app, handle } = createTestServer();
    try {
      const readSettings = async () => {
        const res = await app.request("/api/settings");
        expect(res.status).toBe(200);
        return SettingsResponseSchema.parse(await res.json());
      };

      const initial = await readSettings();
      expect(initial.settings.theme).toBe("system");
      expect(initial.settings.font).toBe("sf-pro");
      expect(initial.settings.glassOpacity).toBe(75);
      expect(initial.settings.pollingIntervalMinutes).toBe(15);
      expect(initial.modelRoutes.length).toBe(6);
      expect(initial.prompts.length).toBe(6);
      expect(initial.prompts.every((p) => !p.isCustom)).toBe(true);
      expect(initial.providerUsage.length).toBe(3);

      // Update app settings
      const patchRes = await app.request("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: "dark",
          font: "inter",
          glassOpacity: 50,
          pollingIntervalMinutes: 30,
          dailySubmissionCap: 12,
          schedulesEnabled: true,
        }),
      });
      expect(patchRes.status).toBe(200);
      expect(AppSettingsSchema.parse(await patchRes.json())).toMatchObject({
        theme: "dark",
        font: "inter",
        glassOpacity: 50,
        pollingIntervalMinutes: 30,
        dailySubmissionCap: 12,
        schedulesEnabled: true,
      });
      expect((await readSettings()).settings).toMatchObject({
        theme: "dark",
        font: "inter",
        glassOpacity: 50,
        pollingIntervalMinutes: 30,
        dailySubmissionCap: 12,
        schedulesEnabled: true,
      });

      const mcRes = await app.request("/api/mission-control");
      expect(mcRes.status).toBe(200);
      const mc = MissionControlResponseSchema.parse(await mcRes.json());
      expect(mc.usage.totalTokens).toBeGreaterThan(0);
      expect(mc.usage.totalRuns).toBeGreaterThan(0);
      expect(mc.usage.providers.length).toBe(3);

      // Update model route
      const routeRes = await app.request("/api/settings/model-routes/tailor_resume", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "agy",
          model: "gemini-4-neon-high",
          thinkingLevel: "high",
        }),
      });
      expect(routeRes.status).toBe(200);
      const routeData = (await routeRes.json()) as {
        route: { stage: string; provider: string; model: string; thinkingLevel: string };
      };
      expect(routeData.route.provider).toBe("agy");
      expect(routeData.route.model).toBe("gemini-4-neon-high");
      expect(routeData.route.thinkingLevel).toBe("high");
      expect(
        (await readSettings()).modelRoutes.find((r) => r.stage === "tailor_resume"),
      ).toMatchObject({
        provider: "agy",
        model: "gemini-4-neon-high",
        thinkingLevel: "high",
      });

      // Customize prompt and reset to default
      const promptRes = await app.request("/api/settings/prompts/extract_keywords", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Custom keyword prompt for testing" }),
      });
      expect(promptRes.status).toBe(200);
      const promptData = (await promptRes.json()) as {
        entry: { isCustom: boolean; prompt: string };
      };
      expect(promptData.entry.isCustom).toBe(true);
      expect(promptData.entry.prompt).toBe("Custom keyword prompt for testing");
      expect(
        (await readSettings()).prompts.find((p) => p.stage === "extract_keywords"),
      ).toMatchObject({
        isCustom: true,
        prompt: "Custom keyword prompt for testing",
      });

      const resetRes = await app.request("/api/settings/prompts/extract_keywords", {
        method: "DELETE",
      });
      expect(resetRes.status).toBe(200);
      const resetData = (await resetRes.json()) as { entry: { isCustom: boolean } };
      expect(resetData.entry.isCustom).toBe(false);
      expect(
        (await readSettings()).prompts.find((p) => p.stage === "extract_keywords")?.isCustom,
      ).toBe(false);

      // Update profile with education + skills
      const profileRes = await app.request("/api/settings/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: "Alex Mercer",
          email: "alex@example.com",
          location: "San Francisco, CA",
          workAuthorization: "US Citizen",
          skills: ["TypeScript", "SQLite"],
          education: [
            {
              id: "edu-1",
              school: "University of Waterloo",
              degree: "B.S.",
              field: "Computer Science",
              endDate: "2024",
            },
          ],
          targetRoles: ["Software Engineer"],
        }),
      });
      expect(profileRes.status).toBe(200);
      const profileData = (await profileRes.json()) as {
        profile: { fullName: string; skills: string[]; education: Array<{ school: string }> };
      };
      expect(profileData.profile.fullName).toBe("Alex Mercer");
      expect(profileData.profile.skills).toEqual(["TypeScript", "SQLite"]);
      expect(profileData.profile.education[0]?.school).toBe("University of Waterloo");
      const persistedProfile = (await readSettings()).profile;
      expect(persistedProfile).toMatchObject({
        fullName: "Alex Mercer",
        skills: ["TypeScript", "SQLite"],
      });
      expect(persistedProfile?.education[0]?.school).toBe("University of Waterloo");

      // Create & delete a story
      const createStoryRes = await app.request("/api/settings/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Cut p99 latency by 60%",
          content: "Rewrote the hot path with batching and connection pooling.",
        }),
      });
      expect(createStoryRes.status).toBe(201);
      const createdStory = (await createStoryRes.json()) as { doc: { id: string } };
      expect((await readSettings()).stories.map((story) => story.id)).toContain(
        createdStory.doc.id,
      );
      const deleteStoryRes = await app.request(`/api/settings/stories/${createdStory.doc.id}`, {
        method: "DELETE",
      });
      expect(deleteStoryRes.status).toBe(200);
      expect((await readSettings()).stories.map((story) => story.id)).not.toContain(
        createdStory.doc.id,
      );
    } finally {
      handle.close();
    }
  });

  it("defaults Auto Prepare and Auto Submit off and persists each one independently", async () => {
    const { app, handle } = createTestServer("onboarded");
    const patch = (body: unknown) =>
      app.request("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const readFlags = async () => {
      const { settings } = SettingsResponseSchema.parse(
        await (await app.request("/api/settings")).json(),
      );
      return { autoPrepare: settings.autoPrepare, autoSubmit: settings.autoSubmit };
    };
    try {
      expect(await readFlags()).toEqual({ autoPrepare: false, autoSubmit: false });

      const submitRes = await patch({ autoSubmit: true });
      expect(submitRes.status).toBe(200);
      expect(AppSettingsSchema.parse(await submitRes.json())).toMatchObject({
        autoPrepare: false,
        autoSubmit: true,
      });
      expect(await readFlags()).toEqual({ autoPrepare: false, autoSubmit: true });

      expect((await patch({ autoPrepare: true })).status).toBe(200);
      expect(await readFlags()).toEqual({ autoPrepare: true, autoSubmit: true });

      expect((await patch({ autoPrepare: "yes" })).status).toBe(400);
      expect((await patch({ autoSubmit: false })).status).toBe(200);
      expect(await readFlags()).toEqual({ autoPrepare: true, autoSubmit: false });
    } finally {
      handle.close();
    }
  });

  it("keeps secrets write-only and changes the logo version when the key changes", async () => {
    const { app, handle } = createTestServer();
    const key = "pk_test_write_only_value";
    const putSecret = (body: unknown, id = "logo_dev") =>
      app.request(`/api/connections/secrets/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const readSettings = async () => {
      const res = await app.request("/api/settings");
      expect(res.status).toBe(200);
      const text = await res.text();
      return { text, settings: SettingsResponseSchema.parse(JSON.parse(text)) };
    };
    try {
      const initial = (await readSettings()).settings;
      expect(initial.connectionSecrets).toEqual({
        logo_dev: false,
        linq_api_key: false,
        gmail_app_password: false,
      });
      expect(initial.logoVersion).toBe("hunter");

      vi.spyOn(Date, "now").mockReturnValue(Date.now());
      const saveRes = await putSecret({ value: `  ${key}  ` });
      expect(saveRes.status).toBe(200);
      const saveText = await saveRes.text();
      expect(saveText).not.toContain(key);
      const saved = ConnectionSecretsResponseSchema.parse(JSON.parse(saveText));
      expect(saved.connectionSecrets).toEqual({
        logo_dev: true,
        linq_api_key: false,
        gmail_app_password: false,
      });
      expect(saved.logoVersion).not.toBe(initial.logoVersion);

      const afterSave = await readSettings();
      expect(afterSave.text).not.toContain(key);
      expect(afterSave.settings.logoVersion).toBe(saved.logoVersion);
      expect(afterSave.settings.connectionSecrets).toEqual(saved.connectionSecrets);

      const replaced = ConnectionSecretsResponseSchema.parse(
        await (await putSecret({ value: "pk_replacement" })).json(),
      );
      expect(replaced.logoVersion).not.toBe(saved.logoVersion);
      expect((await readSettings()).settings.logoVersion).toBe(replaced.logoVersion);

      const patchRes = await app.request("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionSecrets: { logo_dev: false } }),
      });
      expect(patchRes.status).toBe(200);
      expect((await readSettings()).settings.connectionSecrets).toEqual({
        logo_dev: true,
        linq_api_key: false,
        gmail_app_password: false,
      });

      expect((await putSecret({ value: "   " })).status).toBe(400);
      expect((await putSecret({ value: 42 })).status).toBe(400);
      expect((await putSecret({})).status).toBe(400);
      expect((await putSecret({ value: key }, "unknown_secret")).status).toBe(404);
      expect((await readSettings()).settings.connectionSecrets).toEqual({
        logo_dev: true,
        linq_api_key: false,
        gmail_app_password: false,
      });

      const clearRes = await putSecret({ value: null });
      expect(clearRes.status).toBe(200);
      expect(ConnectionSecretsResponseSchema.parse(await clearRes.json())).toEqual({
        connectionSecrets: initial.connectionSecrets,
        logoVersion: initial.logoVersion,
      });
      const cleared = (await readSettings()).settings;
      expect(cleared.connectionSecrets).toEqual(initial.connectionSecrets);
      expect(cleared.logoVersion).toBe(initial.logoVersion);
    } finally {
      vi.restoreAllMocks();
      await app.scheduler.stop();
      handle.close();
    }
  });

  it("refilters open postings immediately when discovery rules change and skips refiltering for non-filter edits", async () => {
    const { app, handle, eventBus } = createTestServer("onboarded");
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    try {
      const now = new Date().toISOString();
      insertPostingWithDescription(
        handle.db,
        {
          id: "post-refilter-1",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-refilter-1",
          company: "SignalCo",
          companyLogoUrl: null,
          title: "Senior Backend Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Remote",
          salaryRange: "$230k - $270k",
          url: "https://boards.greenhouse.io/signalco/jobs/1",
          filterVerdict: "skipped",
          filterReason: 'Title "Senior Backend Engineer" does not match target roles',
          keywordSpansJson: "[]",
          skillTagsJson: null,
          skillTagsVersion: null,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: false,
        },
        "Build distributed TypeScript and PostgreSQL services.",
      );

      const initialMc = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(initialMc.findings.map((f) => f.postingId)).not.toContain("post-refilter-1");

      const baseProfilePayload = {
        fullName: "Alex Mercer",
        email: "alex@example.com",
        location: "San Francisco, CA",
        workAuthorization: "US Citizen",
        skills: ["TypeScript", "PostgreSQL"],
        targetRoles: ["Backend Engineer"],
        discoveryRules: {
          targetRoles: ["Backend Engineer"],
          excludedTitleKeywords: [],
          requiredSeniority: ["Senior"],
          allowedRemotePolicies: ["remote"],
          targetLocations: ["San Francisco", "United States"],
          minSalaryUsd: 200_000,
        },
      };

      const widenRes = await app.request("/api/settings/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(baseProfilePayload),
      });
      expect(widenRes.status).toBe(200);
      const widenData = UpdateProfileSettingsResponseSchema.parse(await widenRes.json());
      expect(widenData.refiltered).toMatchObject({
        newlyPassedCount: 1,
        newlySkippedCount: 0,
      });
      expect(events.some((event) => event.type === "postings.updated")).toBe(true);

      const updatedMc = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(updatedMc.findings.map((f) => f.postingId)).toContain("post-refilter-1");

      // Saving only non-filter fields should not re-filter or emit postings.updated.
      events.length = 0;
      const nonFilterRes = await app.request("/api/settings/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...baseProfilePayload,
          fullName: "Alex J. Mercer",
          summary: "Updated bio without touching discovery rules.",
        }),
      });
      expect(nonFilterRes.status).toBe(200);
      const nonFilterData = UpdateProfileSettingsResponseSchema.parse(await nonFilterRes.json());
      expect(nonFilterData.refiltered).toBeNull();
      expect(events.some((event) => event.type === "postings.updated")).toBe(false);
    } finally {
      await app.scheduler.stop();
      handle.close();
    }
  });
});
