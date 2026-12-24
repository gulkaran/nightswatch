import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ApplicationDetailSchema,
  ConnectionSecretsResponseSchema,
  DraftPageFieldsResponseSchema,
  ExtensionPairingCodeSchema,
  ExtensionProfileSnapshotSchema,
  ExtensionStatusResponseSchema,
  FieldChatResponseSchema,
  type FillReport,
  type FormField,
  MarkSubmittedResponseSchema,
  MatchTabResponseSchema,
  PairExtensionResponseSchema,
  PairedExtensionsResponseSchema,
  ResolveProfileResponseSchema,
  ReviseFieldResponseSchema,
  type SseEvent,
  UnsubmitExtensionApplicationResponseSchema,
  fieldKeyForShape,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { applications, companyLogos, jobPostings, tailoredResumes } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createPairingCode, pairExtension } from "../extension/pairing.js";
import type { ProviderRunRequest, StructuredProviderRunner } from "../providers/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { createApp } from "./app.js";

const EXTENSION_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const OTHER_EXTENSION_ORIGIN = "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba";
const PAGE_ORIGIN = "https://careers.example.com";

const GREENHOUSE_EMBED_TAB = "https://ramp.com/careers/open-roles?gh_jid=6210";
const WORKDAY_APPLY_TAB =
  "https://acme.wd5.myworkdayjobs.com/en-US/External_Careers/job/Canada-Toronto/Senior-Software-Engineer_JR2041/apply/applyManually";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function createHarness(
  options: {
    host?: string;
    auth?: ServerConfig["auth"];
    extensionId?: string;
    onRevision?: () => Promise<void>;
    fetchImpl?: typeof fetch;
  } = {},
) {
  const handle = openTestDatabase();
  seedTestScenario(handle.db, handle.sqlite, "manual-review");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-extension-test-"));
  cleanups.push(() => {
    handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const draftPrompts: string[] = [];
  const researchPrompts: string[] = [];
  const revisionPrompts: string[] = [];
  const structuredRunner: StructuredProviderRunner = {
    async runStructured<T>(request: ProviderRunRequest<T>) {
      if (request.userPrompt.includes("## Revision")) {
        revisionPrompts.push(request.userPrompt);
        await options.onRevision?.();
        return {
          data: request.schema.parse({ text: "I built fleet tools." }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Draft answers to humanize")) {
        const keys = [...request.userPrompt.matchAll(/### key ("(?:[^"\\]|\\.)*")/g)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        return {
          data: request.schema.parse({
            answers: keys.map((key) => ({ key, text: "A friend on the fleet team" })),
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Questions to write")) {
        draftPrompts.push(request.userPrompt);
        const keys = [...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):/gm)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        return {
          data: request.schema.parse({
            answers: keys.map((key) => ({ key, text: "A friend on the fleet team" })),
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 2,
          retries: 0,
          rawOutput: "",
        };
      }
      if (!request.userPrompt.includes("## Application form")) {
        researchPrompts.push(request.userPrompt);
        return {
          data: request.schema.parse({ brief: "- Builds robotics software." }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 2,
          retries: 0,
          rawOutput: "",
        };
      }
      draftPrompts.push(request.userPrompt);
      const keys = [
        ...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):[^\n]*\n {2}TO DRAFT/gm),
      ].map((match) => JSON.parse(match[1] as string) as string);
      const reply = {
        answers: keys.map((key) => ({
          key,
          answer: "value",
          kind: "text",
          text: "A friend on the fleet team",
        })),
      };
      return {
        data: request.schema.parse(reply),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 2,
        retries: 0,
        rawOutput: "",
      };
    },
  };
  const eventBus = new EventBus();
  const config: ServerConfig = {
    host: options.host ?? "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    auth: options.auth ?? { mode: "local" },
    webDistDir: "/tmp/nightswatch-nonexistent-web-dist",
    extensionId: options.extensionId ?? null,
    submitUrlRewrites: [],
  };
  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    heartbeatIntervalMs: 60_000,
    structuredRunner,
    fetchImpl: options.fetchImpl,
    providerWhichImpl: () => null,
  });
  cleanups.push(() => app.drainQueues());
  const events: SseEvent[] = [];
  eventBus.subscribe((event) => events.push(event));

  const writeResumePdf = (applicationId: string) => {
    const file = path.join(dataDir, "resumes", applicationId, "Alex-Rivera-Resume.pdf");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buildTestPdf([[{ x: 72, y: 720, text: "Alex Rivera" }]]));
  };

  /** Pairs the way a person does: a code from Settings, typed into the extension. */
  const pair = async () => {
    const issued = await app.request("/api/connections/extensions/pairing-code", {
      method: "POST",
    });
    expect(issued.status).toBe(201);
    const { code } = ExtensionPairingCodeSchema.parse(await issued.json());
    const res = await extensionRequest("/api/extension/pair", {
      body: { code, deviceName: "Chrome on macOS" },
    });
    expect(res.status).toBe(201);
    return PairExtensionResponseSchema.parse(await res.json());
  };

  const extensionRequest = (
    route: string,
    init: { token?: string; origin?: string | null; body?: unknown; method?: string } = {},
  ) => {
    const headers: Record<string, string> = {};
    if (init.origin !== null) {
      headers.Origin = init.origin ?? EXTENSION_ORIGIN;
    }
    if (init.token) {
      headers.Authorization = `Bearer ${init.token}`;
    }
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    return app.request(route, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  };

  const match = async (token: string, tabUrl: string, frameUrls: string[] = []) => {
    const res = await extensionRequest("/api/extension/match", {
      token,
      body: { tabUrl, frameUrls },
    });
    expect(res.status).toBe(200);
    return MatchTabResponseSchema.parse(await res.json());
  };

  return {
    app,
    handle,
    events,
    draftPrompts,
    researchPrompts,
    revisionPrompts,
    pair,
    extensionRequest,
    match,
    writeResumePdf,
  };
}

function textField(label: string, required: boolean): FormField {
  const shape = { label, kind: "text", options: null } as const;
  return { ...shape, key: fieldKeyForShape(shape), required, source: "page" };
}

describe("extension pairing and origin guard", () => {
  it("pairs from a Settings code once, and the token works until Settings revokes it", async () => {
    const { app, pair, extensionRequest, match } = createHarness();
    const { token, extension } = await pair();
    expect(token).toMatch(/^nwx_/);
    expect(extension).toMatchObject({ deviceName: "Chrome on macOS", lastUsedAt: null });

    expect((await match(token, "https://example.com/")).match).toBe("unknown");
    const listed = PairedExtensionsResponseSchema.parse(
      await (await app.request("/api/connections/extensions")).json(),
    );
    expect(listed.extensions).toHaveLength(1);
    expect(listed.extensions[0]?.lastUsedAt).not.toBeNull();
    // The listing never carries the token.
    expect(JSON.stringify(listed)).not.toContain(token);

    const revoked = await app.request(`/api/connections/extensions/${extension.id}`, {
      method: "DELETE",
    });
    expect(revoked.status).toBe(200);
    expect(PairedExtensionsResponseSchema.parse(await revoked.json()).extensions).toEqual([]);
    const after = await extensionRequest("/api/extension/match", {
      token,
      body: { tabUrl: "https://example.com/" },
    });
    expect(after.status).toBe(401);
    expect(after.headers.get("Access-Control-Allow-Origin")).toBe(EXTENSION_ORIGIN);
  });

  it("reports the paired browser on status until Settings revokes its token", async () => {
    const { app, pair, extensionRequest } = createHarness();
    expect((await extensionRequest("/api/extension/status")).status).toBe(401);
    const { token, extension } = await pair();

    const live = await extensionRequest("/api/extension/status", { token });
    expect(live.status).toBe(200);
    expect(live.headers.get("Access-Control-Allow-Origin")).toBe(EXTENSION_ORIGIN);
    const status = ExtensionStatusResponseSchema.parse(await live.json());
    expect(status.extension).toMatchObject({ id: extension.id, deviceName: "Chrome on macOS" });
    expect(status.extension.lastUsedAt).not.toBeNull();

    await app.request(`/api/connections/extensions/${extension.id}`, { method: "DELETE" });
    const revoked = await extensionRequest("/api/extension/status", { token });
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).toEqual({ error: "This extension token isn't paired" });
  });

  it("accepts a pairing code once, in any case, and never after it expires", async () => {
    const { app, handle, extensionRequest } = createHarness();
    const issued = ExtensionPairingCodeSchema.parse(
      await (
        await app.request("/api/connections/extensions/pairing-code", { method: "POST" })
      ).json(),
    );
    expect(issued.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const wrong = await extensionRequest("/api/extension/pair", {
      body: { code: "AAAA-AAAA", deviceName: "Chrome" },
    });
    expect(wrong.status).toBe(401);
    const typed = issued.code.toLowerCase().replace("-", " ");
    const first = await extensionRequest("/api/extension/pair", {
      body: { code: typed, deviceName: "Chrome" },
    });
    expect(first.status).toBe(201);
    const again = await extensionRequest("/api/extension/pair", {
      body: { code: issued.code, deviceName: "Chrome" },
    });
    expect(again.status).toBe(401);

    const stale = createPairingCode(handle.db, new Date(Date.now() - 11 * 60_000));
    expect(pairExtension(handle.db, { code: stale.code, deviceName: "Chrome" })).toBeNull();
    // A new code replaces the one shown before it.
    const replaced = createPairingCode(handle.db);
    createPairingCode(handle.db);
    expect(pairExtension(handle.db, { code: replaced.code, deviceName: "Chrome" })).toBeNull();
  });

  it("refuses a web page's origin on every extension route, before any handler runs", async () => {
    const { app, pair, extensionRequest } = createHarness();
    const allowedPreflight = await extensionRequest("/api/extension/match", { method: "OPTIONS" });
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get("Access-Control-Allow-Origin")).toBe(EXTENSION_ORIGIN);
    expect(allowedPreflight.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");

    const { token } = await pair();
    const issued = ExtensionPairingCodeSchema.parse(
      await (
        await app.request("/api/connections/extensions/pairing-code", { method: "POST" })
      ).json(),
    );

    for (const origin of [PAGE_ORIGIN, "http://127.0.0.1:3000", "null"]) {
      const pairing = await extensionRequest("/api/extension/pair", {
        origin,
        body: { code: issued.code, deviceName: "Evil page" },
      });
      expect(pairing.status).toBe(403);
      expect(pairing.headers.get("Access-Control-Allow-Origin")).toBeNull();
      const matched = await extensionRequest("/api/extension/match", {
        origin,
        token,
        body: { tabUrl: GREENHOUSE_EMBED_TAB },
      });
      expect(matched.status).toBe(403);
      const resume = await extensionRequest(
        "/api/extension/applications/app-ramp-senior-fe/resume.pdf",
        { origin, token },
      );
      expect(resume.status).toBe(403);
      const preflight = await extensionRequest("/api/extension/match", {
        origin,
        method: "OPTIONS",
      });
      expect(preflight.status).toBe(403);
      expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
    // The refused page didn't consume the code.
    const paired = await extensionRequest("/api/extension/pair", {
      body: { code: issued.code, deviceName: "Chrome" },
    });
    expect(paired.status).toBe(201);
  });

  it("requires an extension token even in local mode, and only the pinned extension when one is set", async () => {
    const local = createHarness();
    const missing = await local.extensionRequest("/api/extension/match", {
      body: { tabUrl: GREENHOUSE_EMBED_TAB },
    });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "Pair the extension first" });
    const bogus = await local.extensionRequest("/api/extension/match", {
      token: "nwx_not-a-token",
      body: { tabUrl: GREENHOUSE_EMBED_TAB },
    });
    expect(bogus.status).toBe(401);

    const pinned = createHarness({ extensionId: "abcdefghijklmnopabcdefghijklmnop" });
    const { token } = await pinned.pair();
    const other = await pinned.extensionRequest("/api/extension/match", {
      origin: OTHER_EXTENSION_ORIGIN,
      token,
      body: { tabUrl: GREENHOUSE_EMBED_TAB },
    });
    expect(other.status).toBe(403);
  });

  it("keeps the instance token and the extension token apart in token mode", async () => {
    const { app, extensionRequest } = createHarness({
      auth: { mode: "token", token: "instance-secret" },
    });
    // Settings, behind the instance token, issues the code.
    expect(
      (await app.request("/api/connections/extensions/pairing-code", { method: "POST" })).status,
    ).toBe(401);
    const issued = await app.request("/api/connections/extensions/pairing-code", {
      method: "POST",
      headers: { Authorization: "Bearer instance-secret" },
    });
    const { code } = ExtensionPairingCodeSchema.parse(await issued.json());
    const paired = await extensionRequest("/api/extension/pair", {
      body: { code, deviceName: "Chrome" },
    });
    const { token } = PairExtensionResponseSchema.parse(await paired.json());

    const withInstanceToken = await extensionRequest("/api/extension/match", {
      token: "instance-secret",
      body: { tabUrl: GREENHOUSE_EMBED_TAB },
    });
    expect(withInstanceToken.status).toBe(401);
    const withExtensionToken = await extensionRequest("/api/extension/match", {
      token,
      body: { tabUrl: GREENHOUSE_EMBED_TAB },
    });
    expect(withExtensionToken.status).toBe(200);
    const webRoute = await app.request("/api/mission-control", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(webRoute.status).toBe(401);
  });
});

describe("extension engine API", () => {
  it("suggests a direct engine only for a proxy on a different loopback port", async () => {
    const { app } = createHarness();
    const headers = { Host: "localhost:5173", "Content-Type": "application/json" };
    const issued = ExtensionPairingCodeSchema.parse(
      await (
        await app.request("/api/connections/extensions/pairing-code", { method: "POST", headers })
      ).json(),
    );
    expect(issued.engineUrl).toBe("http://127.0.0.1:3000");
    const paired = PairExtensionResponseSchema.parse(
      await (
        await app.request("/api/extension/pair", {
          method: "POST",
          headers,
          body: JSON.stringify({ code: issued.code, deviceName: "test" }),
        })
      ).json(),
    );
    expect(paired.engineUrl).toBe(issued.engineUrl);
    const status = async (host: string, forwarded?: string) => {
      const response = await app.request("/api/extension/status", {
        headers: {
          Host: host,
          Authorization: `Bearer ${paired.token}`,
          ...(forwarded && { "X-Forwarded-Host": forwarded }),
        },
      });
      return ExtensionStatusResponseSchema.parse(await response.json()).engineUrl;
    };
    expect(await status("[::1]:5173")).toBe(issued.engineUrl);
    expect(await status("127.0.0.1:3000", "localhost:5173")).toBe(issued.engineUrl);
    expect(await status("localhost:3000")).toBeUndefined();
    expect(await status("localhost:5173", "machine.ts.net")).toBeUndefined();
    expect(await status("nightswatch:5173")).toBeUndefined();
    expect(await status("100.68.1.2:5173")).toBeUndefined();
    const docker = createHarness({ host: "0.0.0.0" });
    expect(
      await (
        await docker.app.request("/api/connections/extensions/pairing-code", {
          method: "POST",
          headers,
        })
      ).json(),
    ).not.toHaveProperty("engineUrl");
  });

  it("recovers a prepared tab by origin and a submitted tab by its indexed receipt URL", async () => {
    const { pair, extensionRequest, match, handle, events } = createHarness();
    const { token } = await pair();
    const applicationId = "app-acme-senior-swe";
    const expected = { match: "prepared", application: { id: applicationId } };
    const hinted = async (tabUrl: string, id = applicationId) =>
      (
        await extensionRequest("/api/extension/match", {
          token,
          body: { tabUrl, applicationId: id },
        })
      ).json();
    const receipt = "https://acme.wd5.myworkdayjobs.com/External_Careers/thank-you";
    expect(await hinted(receipt)).toMatchObject(expected);
    expect(await hinted(receipt, "not-an-application")).toEqual({ match: "unknown" });
    expect(await hinted("https://unrelated.example/thank-you")).toEqual({ match: "unknown" });
    expect(await hinted(WORKDAY_APPLY_TAB.replace("JR2041", "JR9999"))).toEqual({
      match: "unknown",
    });
    expect(
      await match(
        token,
        "https://job-boards.greenhouse.io/ramp/jobs/6210/apply/confirmation/?src=site",
      ),
    ).toMatchObject({ application: { id: "app-ramp-senior-fe" } });
    const submit = async (confirmationUrl?: string) => {
      const res = await extensionRequest(`/api/extension/applications/${applicationId}/submitted`, {
        token,
        body: { reports: [], confirmationUrl },
      });
      expect(res.status).toBe(200);
      return MarkSubmittedResponseSchema.parse(await res.json()).application;
    };
    const submitted = await submit();
    expect(submitted.status).toBe("submitted");
    const url = "https://careers.example.com/receipt";
    expect(await submit(`${url}/?tracking=private#top`)).toEqual(submitted);
    expect(await submit("https://another.example/success")).toEqual(submitted);
    expect(
      handle.sqlite
        .prepare("SELECT confirmation_url FROM applications WHERE id = ?")
        .get(applicationId),
    ).toEqual({ confirmation_url: url });
    expect(handle.sqlite.pragma("index_list(applications)")).toContainEqual(
      expect.objectContaining({ name: "idx_applications_confirmation_url" }),
    );
    expect(await match(token, `${url}?via=reload`)).toMatchObject({
      ...expected,
      application: submitted,
    });
    expect(await hinted(receipt)).toMatchObject({ ...expected, application: submitted });
    expect(events.filter((event) => event.type === "application.updated")).toHaveLength(1);
  });

  it("matches a careers page embedding Greenhouse by gh_jid, and its job_app iframe", async () => {
    const { pair, match } = createHarness();
    const { token } = await pair();

    const byTab = await match(token, GREENHOUSE_EMBED_TAB);
    expect(byTab).toMatchObject({
      match: "prepared",
      posting: { id: "job-ramp-senior-fe", source: "greenhouse", company: "Ramp" },
      application: { id: "app-ramp-senior-fe", needsInputReason: "unresolved_fields" },
      profile: { fullName: "Alex Rivera", email: "alex.rivera@example.com" },
    });
    const byFrame = await match(token, "https://ramp.com/careers", [
      "about:blank",
      "https://job-boards.greenhouse.io/embed/job_app?for=ramp&token=6210",
    ]);
    expect(byFrame).toEqual(byTab);
    // A different board's job with the same id is not this posting.
    expect((await match(token, "https://job-boards.greenhouse.io/other/jobs/6210")).match).toBe(
      "unknown",
    );
  });

  it("matches a Workday apply step under any locale and location segment, with a resume path once the PDF exists", async () => {
    const { pair, match, writeResumePdf } = createHarness();
    const { token } = await pair();

    const before = await match(token, WORKDAY_APPLY_TAB);
    expect(before).toMatchObject({
      match: "prepared",
      posting: { id: "job-acme-senior-swe", source: "workday" },
      application: { needsInputReason: "extension_required", resumePath: null },
    });
    if (before.match !== "prepared") {
      throw new Error("expected a prepared match");
    }
    expect(before.application.fields).toEqual([]);

    writeResumePdf("app-acme-senior-swe");
    const after = await match(token, WORKDAY_APPLY_TAB);
    expect(after.match === "prepared" && after.application.resumePath).toBe(
      "/api/extension/applications/app-acme-senior-swe/resume.pdf",
    );
    // Another tenant's job with the same requisition is not this posting.
    expect(
      (
        await match(
          token,
          "https://globex.wd1.myworkdayjobs.com/en-US/External_Careers/job/Toronto/Senior-Software-Engineer_JR2041/apply",
        )
      ).match,
    ).toBe("unknown");
  });

  it("reports a known posting that hasn't been prepared, and unknown for anything else", async () => {
    const { pair, match } = createHarness();
    const { token } = await pair();
    expect(await match(token, "https://jobs.ashbyhq.com/notion/8822/application")).toEqual({
      match: "not_prepared",
      posting: {
        id: "job-notion-editor-swe",
        source: "ashby",
        company: "Notion",
        title: "Senior Software Engineer, Editor",
        location: "New York, NY",
        remotePolicy: "Hybrid",
        salaryRange: null,
        postedAt: "2026-04-15T18:10:00.000Z",
        companyLogoUrl: "/api/extension/logos/notion.so?v=hunter",
      },
      applicationId: null,
      prepareStatus: null,
    });
    expect(await match(token, "https://jobs.ashbyhq.com/notion/9999")).toEqual({
      match: "unknown",
    });
  });

  it("prefers the published date and the server logo route for derivable companies, falling back to credential-free HTTPS URLs otherwise", async () => {
    const { handle, pair, match } = createHarness();
    const { token } = await pair();
    const publishedAt = "2026-04-01T00:00:00.000Z";
    const directLogoUrl = "https://cdn.example.com/ramp.png";
    handle.db
      .update(jobPostings)
      .set({ publishedAt, companyLogoUrl: directLogoUrl })
      .where(eq(jobPostings.id, "job-ramp-senior-fe"))
      .run();
    expect(await match(token, GREENHOUSE_EMBED_TAB)).toMatchObject({
      posting: {
        location: "San Francisco, CA",
        remotePolicy: "Hybrid",
        salaryRange: "$220k - $280k + equity",
        postedAt: publishedAt,
        companyLogoUrl: "/api/extension/logos/ramp.com?v=hunter",
      },
    });

    handle.db
      .update(jobPostings)
      .set({ company: "???", companyLogoUrl: directLogoUrl })
      .where(eq(jobPostings.id, "job-ramp-senior-fe"))
      .run();
    expect(await match(token, GREENHOUSE_EMBED_TAB)).toMatchObject({
      posting: { companyLogoUrl: directLogoUrl },
    });

    handle.db
      .update(jobPostings)
      .set({ companyLogoUrl: "https://user:pass@example.com/logo" })
      .where(eq(jobPostings.id, "job-ramp-senior-fe"))
      .run();
    expect(await match(token, GREENHOUSE_EMBED_TAB)).toMatchObject({
      posting: { companyLogoUrl: null },
    });
  });

  it("serves the cached company logo only to a paired extension", async () => {
    const { app, handle, pair, match, extensionRequest } = createHarness();
    const { token } = await pair();
    handle.db
      .update(jobPostings)
      .set({ companyLogoUrl: "https://user:pass@example.com/logo" })
      .where(eq(jobPostings.id, "job-ramp-senior-fe"))
      .run();
    const bytes = Buffer.from([137, 80, 78, 71]);
    const darkBytes = Buffer.from([137, 80, 78, 71, 1]);
    handle.db
      .insert(companyLogos)
      .values([
        {
          domain: "ramp.com",
          theme: "light",
          provider: "hunter",
          contentType: "image/png",
          bytes,
          fetchedAt: new Date().toISOString(),
        },
        {
          domain: "ramp.com",
          theme: "dark",
          provider: "hunter",
          contentType: "image/png",
          bytes: darkBytes,
          fetchedAt: new Date().toISOString(),
        },
      ])
      .run();
    const route = "/api/extension/logos/ramp.com?v=hunter";
    expect(await match(token, GREENHOUSE_EMBED_TAB)).toMatchObject({
      posting: { companyLogoUrl: route },
    });
    expect((await extensionRequest(route)).status).toBe(401);
    expect((await extensionRequest(route, { token: "invalid" })).status).toBe(401);
    const response = await extensionRequest(route, { token });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=2592000");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);

    const darkResponse = await extensionRequest(`${route}&theme=dark`, { token });
    expect(darkResponse.status).toBe(200);
    expect(Buffer.from(await darkResponse.arrayBuffer())).toEqual(darkBytes);

    expect((await extensionRequest(`${route}&theme=sepia`, { token })).status).toBe(400);

    const saved = await app.request("/api/connections/secrets/logo_dev", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "pk_test" }),
    });
    const { logoVersion } = ConnectionSecretsResponseSchema.parse(await saved.json());
    expect(await match(token, GREENHOUSE_EMBED_TAB)).toMatchObject({
      posting: {
        companyLogoUrl: `/api/extension/logos/ramp.com?v=${encodeURIComponent(logoVersion)}`,
      },
    });
  });

  it("serves the tailored resume PDF to a paired extension only", async () => {
    const { pair, extensionRequest, writeResumePdf } = createHarness();
    const { token } = await pair();
    const route = "/api/extension/applications/app-acme-senior-swe/resume.pdf";
    expect((await extensionRequest(route, { token })).status).toBe(404);

    writeResumePdf("app-acme-senior-swe");
    const res = await extensionRequest(route, { token });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(EXTENSION_ORIGIN);
    expect(
      Buffer.from(await res.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
    expect((await extensionRequest(route)).status).toBe(401);
  });

  it("resolves page fields without any provider calls and returns only unanswered draft keys", async () => {
    const { app, pair, extensionRequest, events, researchPrompts, draftPrompts, revisionPrompts } =
      createHarness();
    const { token } = await pair();
    const id = "app-acme-senior-swe";
    const route = `/api/extension/applications/${id}/resolve-profile`;
    const first = textField("First name", true);
    const salary = textField("Salary expectations", true);
    const why = textField("Why this role?", true);
    const secret = textField("Social Security Number", true);
    const fields = [why, first, secret, salary];
    const res = await extensionRequest(route, { token, body: { fields } });
    expect(res.status).toBe(200);
    const result = ResolveProfileResponseSchema.parse(await res.json());
    expect(result.fields.map((entry) => entry.field)).toEqual(fields);
    expect(result.pendingAiKeys).toEqual([why.key]);
    expect(result.fields.map((entry) => entry.answer)).toMatchObject([
      { status: "unresolved" },
      { status: "ready", origin: "profile", value: { text: "Alex" } },
      { status: "unresolved" },
      { status: "ready", origin: "profile", value: { text: "250000" } },
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "application.updated", applicationId: id }),
    );
    const detail = ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${id}`)).json(),
    );
    expect(detail.application.needsInputReason).toBe("unresolved_fields");
    expect(detail.fields).toEqual(result.fields);
    const edit = await app.request(`/api/applications/${id}/fields/${first.key}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: { kind: "text", text: "Lex" } }),
    });
    expect(edit.status).toBe(200);
    const again = await extensionRequest(route, { token, body: { fields: [first, why] } });
    expect(ResolveProfileResponseSchema.parse(await again.json())).toMatchObject({
      fields: [
        { answer: { origin: "user", value: { text: "Lex" } } },
        { answer: { status: "unresolved" } },
      ],
      pendingAiKeys: [why.key],
    });
    expect([...researchPrompts, ...draftPrompts, ...revisionPrompts]).toEqual([]);
    expect(
      (await extensionRequest(route, { token, body: { fields: [first, first] } })).status,
    ).toBe(400);
    expect(
      (await extensionRequest(route, { token, body: { fields: [{ ...first, source: "api" }] } }))
        .status,
    ).toBe(400);
    expect(
      (
        await extensionRequest(route.replace(id, "app-vercel-design-eng"), {
          token,
          body: { fields },
        })
      ).status,
    ).toBe(409);
  });

  it("revises the live text with prior turns, scoped to one question, and persists both turns and the answer", async () => {
    const { pair, app, extensionRequest, researchPrompts, revisionPrompts, events } =
      createHarness();
    const { token } = await pair();
    const id = "app-acme-senior-swe";
    const base = `/api/extension/applications/${id}`;
    const why = { ...textField("Why Acme?", true), kind: "textarea", key: "cards[why][0]" };
    const other = textField("First name", true);
    await extensionRequest(`${base}/resolve-profile`, { token, body: { fields: [why, other] } });
    const path = `${base}/fields/${encodeURIComponent(why.key)}`;
    const chat = async (route: string) =>
      FieldChatResponseSchema.parse(
        await (await extensionRequest(`${route}/chat`, { token })).json(),
      ).messages;
    expect(await chat(path)).toEqual([]);
    const body = {
      instruction: "Make this shorter",
      currentText: "My live draft about fleet tools.",
      fieldLabel: "What interests you about Acme?",
    };
    const eventCount = events.length;
    const res = await extensionRequest(`${path}/revise`, { token, body });
    expect(res.status).toBe(200);
    const result = ReviseFieldResponseSchema.parse(await res.json());
    expect(result).toMatchObject({
      text: "I built fleet tools.",
      answer: {
        status: "ready",
        origin: "ai",
        value: { kind: "text", text: "I built fleet tools." },
      },
      messages: [
        { role: "user", fieldKey: why.key, section: "answers", content: body.instruction },
        {
          role: "assistant",
          fieldKey: why.key,
          section: "answers",
          content: "I built fleet tools.",
        },
      ],
    });
    expect(events.slice(eventCount)).toContainEqual(
      expect.objectContaining({ type: "application.updated", applicationId: id }),
    );
    expect(await chat(path)).toEqual(result.messages);
    expect(await chat(`${base}/fields/${other.key}`)).toEqual([]);
    const detail = ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${id}`)).json(),
    );
    expect(detail.fields[0]?.answer).toEqual(result.answer);
    expect(detail.application.needsInputReason).toBe("extension_required");
    for (const part of [
      body.currentText,
      body.instruction,
      body.fieldLabel,
      "Acme Robotics",
      "## Resume",
      "## Candidate evidence",
      "First name",
      "Alex",
    ]) {
      expect(revisionPrompts[0]).toContain(part);
    }
    const second = await extensionRequest(`${path}/revise`, {
      token,
      body: { instruction: "Use my own wording", currentText: "I wrote this myself." },
    });
    expect(second.status).toBe(200);
    expect(revisionPrompts[1]).toContain(body.instruction);
    expect(revisionPrompts[1]).toContain("I wrote this myself.");
    expect(researchPrompts).toHaveLength(0);
    expect(await chat(path)).toHaveLength(4);
    const cached = await extensionRequest(`${base}/resolve-profile`, {
      token,
      body: { fields: [why] },
    });
    expect(await cached.json()).toMatchObject({
      fields: [{ answer: result.answer }],
      pendingAiKeys: [],
    });
  });

  it("does not overwrite a manual edit during a revision or save partial turns", async () => {
    const route = "/api/extension/applications/app-ramp-senior-fe/fields/ramp-senior-fe-why";
    const { app, pair, extensionRequest } = createHarness({
      onRevision: async () => {
        const edit = await app.request(route.replace("/extension", ""), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ value: { kind: "text", text: "Manual edit" } }),
        });
        expect(edit.status).toBe(200);
      },
    });
    const { token } = await pair();
    const revision = await extensionRequest(`${route}/revise`, {
      token,
      body: { instruction: "Shorten", currentText: "Original" },
    });
    expect(revision.status).toBe(409);
    expect(await (await extensionRequest(`${route}/chat`, { token })).json()).toEqual({
      messages: [],
    });
    const detail = ApplicationDetailSchema.parse(
      await (await app.request("/api/applications/app-ramp-senior-fe")).json(),
    );
    expect(
      detail.fields.find((row) => row.field.key === "ramp-senior-fe-why")?.answer,
    ).toMatchObject({ origin: "user", value: { text: "Manual edit" } });
  });

  it("rejects invalid revision targets before invoking a provider", async () => {
    const { pair, extensionRequest, revisionPrompts, researchPrompts } = createHarness();
    const { token } = await pair();
    const base = "/api/extension/applications/app-acme-senior-swe";
    const secret = textField("Passport Number", true);
    const agreement = { ...textField("Privacy policy", true), kind: "boolean" };
    await extensionRequest(`${base}/resolve-profile`, {
      token,
      body: { fields: [secret, agreement] },
    });
    const body = { instruction: "Rewrite", currentText: "" };
    for (const field of [secret, agreement]) {
      expect(
        (await extensionRequest(`${base}/fields/${field.key}/revise`, { token, body })).status,
      ).toBe(400);
    }
    expect((await extensionRequest(`${base}/fields/missing/revise`, { token, body })).status).toBe(
      404,
    );
    expect((await extensionRequest(`${base}/fields/missing/chat`)).status).toBe(401);
    expect(
      (
        await extensionRequest(
          "/api/extension/applications/app-vercel-design-eng/fields/why/revise",
          { token, body },
        )
      ).status,
    ).toBe(409);
    expect([...revisionPrompts, ...researchPrompts]).toEqual([]);
  });

  it("stores page fields, drafts the unanswered ones once, and keeps existing answers", async () => {
    const { pair, extensionRequest, draftPrompts, researchPrompts, events, app } = createHarness();
    const { token } = await pair();
    const preferred = textField("Preferred first name", true);
    const motivation = textField("Why do you want to work at Acme Robotics?", true);
    const route = "/api/extension/applications/app-acme-senior-swe/draft";

    const res = await extensionRequest(route, { token, body: { fields: [motivation, preferred] } });
    expect(res.status).toBe(200);
    const drafted = DraftPageFieldsResponseSchema.parse(await res.json()).fields;
    expect(drafted.map((entry) => [entry.field.key, entry.field.source, entry.answer])).toEqual([
      [
        motivation.key,
        "page",
        {
          status: "ready",
          value: { kind: "text", text: "A friend on the fleet team" },
          origin: "ai",
        },
      ],
      [
        preferred.key,
        "page",
        { status: "ready", value: { kind: "text", text: "Alex" }, origin: "profile" },
      ],
    ]);
    expect(draftPrompts).toHaveLength(1);
    expect(draftPrompts[0]).toContain("Why do you want to work at Acme Robotics?");
    expect(draftPrompts[0]).toContain("Builds robotics software.");
    expect(researchPrompts).toHaveLength(1);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "application.updated",
        applicationId: "app-acme-senior-swe",
      }),
    );

    const repeat = await extensionRequest(route, { token, body: { fields: [motivation] } });
    expect(repeat.status).toBe(200);
    expect(draftPrompts).toHaveLength(1);

    const detail = ApplicationDetailSchema.parse(
      await (await app.request("/api/applications/app-acme-senior-swe")).json(),
    );
    expect(detail.fields.find((entry) => entry.field.key === motivation.key)?.answer.origin).toBe(
      "ai",
    );
    expect(detail.traceSteps.map((step) => step.stage)).toContain("draft_answers");

    const notPage = await extensionRequest(route, {
      token,
      body: { fields: [{ ...motivation, source: "api" }] },
    });
    expect(notPage.status).toBe(400);
  });

  it("marks a prepared application submitted from its fill reports, once", async () => {
    const { pair, extensionRequest, events, app } = createHarness();
    const { token } = await pair();
    const resolved = await extensionRequest(
      "/api/extension/applications/app-acme-senior-swe/resolve-profile",
      {
        token,
        body: { fields: [textField("First name", true)] },
      },
    );
    const [first] = DraftPageFieldsResponseSchema.parse(await resolved.json()).fields;
    if (!first) throw new Error("First name was not resolved");
    const unseen = textField("Pronouns", false);
    const reports: FillReport[] = [
      {
        frameUrl: WORKDAY_APPLY_TAB,
        passes: 1,
        stable: true,
        fields: [
          {
            field: first.field,
            status: "verified",
            expected: { kind: "text", text: "Alex" },
            observed: { kind: "text", text: "Alexander" },
            detail: null,
          },
        ],
      },
      {
        frameUrl: `${WORKDAY_APPLY_TAB}#step-2`,
        passes: 1,
        stable: true,
        fields: [
          {
            field: first.field,
            status: "verified",
            expected: { kind: "text", text: "Alex" },
            observed: { kind: "text", text: "Alex" },
            detail: null,
          },
          {
            field: unseen,
            status: "unresolved",
            expected: null,
            observed: { kind: "text", text: "they/them" },
            detail: null,
          },
        ],
      },
      {
        // The review step renders no fields: every stored one is missing there.
        frameUrl: `${WORKDAY_APPLY_TAB}#review`,
        passes: 0,
        stable: true,
        fields: [
          {
            field: first.field,
            status: "missing",
            expected: { kind: "text", text: "Alex" },
            observed: null,
            detail: "The page doesn't render this field",
          },
        ],
      },
    ];
    const route = "/api/extension/applications/app-acme-senior-swe/submitted";
    const res = await extensionRequest(route, { token, body: { reports } });
    expect(res.status).toBe(200);
    const { application } = MarkSubmittedResponseSchema.parse(await res.json());
    expect(application).toMatchObject({ status: "submitted", needsInputReason: null });
    expect(application.submittedAt).not.toBeNull();
    const byKey = new Map(application.fields.map((entry) => [entry.field.key, entry]));
    // The last report that renders a field wins, and a field nobody stored is kept as the page
    // showed it.
    expect(byKey.get(first.field.key)?.submittedValue).toEqual({ kind: "text", text: "Alex" });
    expect(byKey.get(unseen.key)).toMatchObject({
      field: { label: "Pronouns", source: "page" },
      answer: { status: "unresolved" },
      submittedValue: { kind: "text", text: "they/them" },
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "application.updated",
        applicationId: "app-acme-senior-swe",
        status: "submitted",
      }),
    );

    // Submitted locks the fields, and Mission Control lists it as submitted.
    const locked = await app.request(
      `/api/applications/app-acme-senior-swe/fields/${encodeURIComponent(first.field.key)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: { kind: "text", text: "Al" } }),
      },
    );
    expect(locked.status).toBe(409);
    const control = await (await app.request("/api/mission-control")).json();
    expect(control.submitted.map((item: { id: string }) => item.id)).toContain(
      "app-acme-senior-swe",
    );

    // Sending it again changes nothing.
    const eventCount = events.length;
    const again = await extensionRequest(route, { token, body: { reports: [reports[0]] } });
    expect(again.status).toBe(200);
    expect(MarkSubmittedResponseSchema.parse(await again.json()).application).toEqual(application);
    expect(events).toHaveLength(eventCount);
  });

  it("restores a dismissed posting it submits, and refuses an application Prepare hasn't finished", async () => {
    const { pair, extensionRequest, events, app } = createHarness();
    const { token } = await pair();
    await app.request("/api/postings/job-ramp-senior-fe/dismiss", { method: "POST" });
    const report: FillReport = {
      frameUrl: GREENHOUSE_EMBED_TAB,
      passes: 1,
      stable: true,
      fields: [],
    };

    const res = await extensionRequest("/api/extension/applications/app-ramp-senior-fe/submitted", {
      token,
      body: { reports: [report] },
    });
    expect(res.status).toBe(200);
    expect(events).toContainEqual({
      type: "postings.dismissal_changed",
      postingIds: ["job-ramp-senior-fe"],
      dismissedAt: null,
    });

    const opened = await app.request("/api/postings/job-notion-editor-swe/application", {
      method: "POST",
    });
    const { applicationId } = await opened.json();
    const early = await extensionRequest(`/api/extension/applications/${applicationId}/submitted`, {
      token,
      body: { reports: [report] },
    });
    expect(early.status).toBe(409);
    const missing = await extensionRequest("/api/extension/applications/app-nope/submitted", {
      token,
      body: { reports: [report] },
    });
    expect(missing.status).toBe(404);
  });

  it("matches tenant-scoped externalIds (Gem, Rippling, SmartRecruiters, etc.)", async () => {
    const { handle, pair, extensionRequest } = createHarness();
    const { token } = await pair();
    const now = "2026-04-01T00:00:00.000Z";
    const gemUrl = "https://jobs.gem.com/vorsystems/am9icG9zdDrUZqz3dGA3td9R7KJzOS-X";
    handle.db
      .insert(jobPostings)
      .values({
        id: "job-vor-gem",
        boardId: null,
        source: "gem",
        externalId: "vorsystems:am9icG9zdDrUZqz3dGA3td9R7KJzOS-X",
        title: "Full Stack Engineer",
        company: "Vorsystems",
        companyLogoUrl: null,
        url: gemUrl,
        location: "Remote",
        remotePolicy: "remote",
        hasDescription: true,
        salaryRange: null,
        publishedAt: now,
        discoveredAt: now,
        filterVerdict: "pass",
        keywordSpansJson: "[]",
      })
      .run();
    handle.db
      .insert(applications)
      .values({
        id: "app-vor-gem",
        jobPostingId: "job-vor-gem",
        status: "needs_input",
        needsInputReason: "extension_required",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    for (const tabUrl of [gemUrl, `${gemUrl}/apply`]) {
      const res = await extensionRequest("/api/extension/match", { token, body: { tabUrl } });
      expect(res.status).toBe(200);
      const parsed = MatchTabResponseSchema.parse(await res.json());
      expect(parsed.match).toBe("prepared");
      if (parsed.match === "prepared") {
        expect(parsed.posting.id).toBe("job-vor-gem");
        expect(parsed.application.id).toBe("app-vor-gem");
      }
    }
  });

  it("matches SmartRecruiters OneClick publication UUID URLs to stored numeric postings and caches the lookup", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);
      if (
        url ===
        "https://api.smartrecruiters.com/v1/companies/Bet3651/postings/685bc2aa-84b4-489b-9bf1-273954bd45a9"
      ) {
        return new Response(
          JSON.stringify({
            id: "744000168773228",
            uuid: "685bc2aa-84b4-489b-9bf1-273954bd45a9",
            company: { name: "bet365", identifier: "Bet3651" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/postings/timeout-uuid")) {
        throw new Error("network down");
      }
      return new Response(JSON.stringify({ code: "RESOURCE_NOT_FOUND" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    };

    const { handle, pair, extensionRequest } = createHarness({ fetchImpl });
    const { token } = await pair();
    const now = "2026-12-23T15:34:21.243Z";
    handle.db
      .insert(jobPostings)
      .values({
        id: "job-bet365-sr",
        boardId: null,
        source: "smartrecruiters",
        externalId: "bet3651:744000168773228",
        title: "Software Engineer, Sports Platform",
        company: "bet365",
        companyLogoUrl: null,
        url: "https://jobs.smartrecruiters.com/Bet3651/744000168773228-software-engineer-sports-platform",
        location: "Denver, Colorado, United States",
        remotePolicy: "Unknown",
        hasDescription: true,
        salaryRange: null,
        publishedAt: now,
        discoveredAt: now,
        filterVerdict: "passed",
        keywordSpansJson: "[]",
      })
      .run();
    handle.db
      .insert(applications)
      .values({
        id: "app-bet365-sr",
        jobPostingId: "job-bet365-sr",
        status: "needs_input",
        needsInputReason: "extension_required",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const oneClickUrl =
      "https://jobs.smartrecruiters.com/oneclick-ui/company/Bet3651/publication/685bc2aa-84b4-489b-9bf1-273954bd45a9?dcr_ci=Bet3651";

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await extensionRequest("/api/extension/match", {
        token,
        body: { tabUrl: oneClickUrl },
      });
      expect(res.status).toBe(200);
      const parsed = MatchTabResponseSchema.parse(await res.json());
      expect(parsed.match).toBe("prepared");
      if (parsed.match === "prepared") {
        expect(parsed.posting.id).toBe("job-bet365-sr");
        expect(parsed.application.id).toBe("app-bet365-sr");
      }
    }
    expect(requestedUrls).toHaveLength(1);

    for (const unmatched of [
      "https://jobs.smartrecruiters.com/oneclick-ui/company/OtherCo/publication/685bc2aa-84b4-489b-9bf1-273954bd45a9",
      "https://jobs.smartrecruiters.com/oneclick-ui/company/Bet3651/publication/00000000-0000-0000-0000-000000000000",
      "https://jobs.smartrecruiters.com/oneclick-ui/company/Bet3651/publication/timeout-uuid",
    ]) {
      const res = await extensionRequest("/api/extension/match", {
        token,
        body: { tabUrl: unmatched },
      });
      expect(res.status).toBe(200);
      expect(MatchTabResponseSchema.parse(await res.json())).toEqual({ match: "unknown" });
    }
  });

  it("returns the standalone profile and base resume snapshot, and tailored resume on matched applications", async () => {
    const { handle, pair, extensionRequest, match } = createHarness();
    expect((await extensionRequest("/api/extension/profile")).status).toBe(401);
    const { token } = await pair();

    const profileRes = await extensionRequest("/api/extension/profile", { token });
    expect(profileRes.status).toBe(200);
    const snapshot = ExtensionProfileSnapshotSchema.parse(await profileRes.json());
    expect(snapshot.profile?.fullName).toBe("Alex Rivera");
    expect(snapshot.resumeSource).toBe("base");
    expect(snapshot.resume?.header.name).toBe("Alex Rivera");
    const employers = snapshot.resume?.experience.map(({ company }) => company) ?? [];
    expect(employers.length).toBeGreaterThan(0);
    expect(Object.keys(snapshot.companyLogos).sort()).toEqual([...new Set(employers)].sort());

    const tailoredResume = {
      header: {
        name: "Alex Rivera",
        phone: "415-555-0199",
        email: "alex.rivera@example.com",
        linkedin: "https://linkedin.com/in/alexrivera",
        github: "https://github.com/alexrivera",
        website: "https://alexrivera.dev",
      },
      experience: [
        {
          id: "exp-1",
          company: "Shopify",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Staff Frontend Engineer",
              dates: "Jan 2023 - Present",
              bullets: [{ id: "b1", text: "Built **fast** financial dashboards." }],
            },
          ],
        },
        {
          id: "exp-2",
          company: "???",
          location: "",
          roles: [
            {
              id: "role-2",
              title: "Engineer",
              dates: "2022",
              bullets: [{ id: "b2", text: "Shipped." }],
            },
          ],
        },
      ],
      projects: [],
      education: [],
      skills: [{ id: "sk-1", category: "Core", items: ["TypeScript", "React"] }],
    };
    handle.db
      .update(tailoredResumes)
      .set({ resumeJson: JSON.stringify(tailoredResume) })
      .where(eq(tailoredResumes.applicationId, "app-ramp-senior-fe"))
      .run();

    const matched = await match(token, GREENHOUSE_EMBED_TAB);
    expect(matched.match).toBe("prepared");
    if (matched.match === "prepared") {
      expect(matched.resumeSource).toBe("tailored");
      expect(matched.resume?.experience[0]?.company).toBe("Shopify");
      expect(matched.companyLogos).toEqual({
        Shopify: "/api/extension/logos/shopify.com?v=hunter",
      });
    }
  });

  it("unsubmits a submitted application from the extension or web API, restoring edits and clearing confirmation state", async () => {
    const { app, handle, pair, extensionRequest, events } = createHarness();
    const { token } = await pair();
    const id = "app-acme-senior-swe";
    const receipt = "https://acme.wd5.myworkdayjobs.com/External_Careers/thank-you";

    await extensionRequest(`/api/extension/applications/${id}/resolve-profile`, {
      token,
      body: { fields: [textField("First name", true)] },
    });
    const markRes = await extensionRequest(`/api/extension/applications/${id}/submitted`, {
      token,
      body: { reports: [], confirmationUrl: receipt },
    });
    expect(markRes.status).toBe(200);

    const unsubmitRes = await extensionRequest(`/api/extension/applications/${id}/unsubmit`, {
      token,
      method: "POST",
    });
    expect(unsubmitRes.status).toBe(200);
    const { application } = UnsubmitExtensionApplicationResponseSchema.parse(
      await unsubmitRes.json(),
    );
    expect(application).toMatchObject({
      id,
      status: "needs_input",
      needsInputReason: "extension_required",
      submittedAt: null,
    });
    expect(application.fields[0]?.submittedValue).toBeNull();
    expect(
      handle.sqlite.prepare("SELECT confirmation_url FROM applications WHERE id = ?").get(id),
    ).toEqual({ confirmation_url: null });
    expect(events.at(-1)).toMatchObject({
      type: "application.updated",
      applicationId: id,
      status: "needs_input",
    });

    expect(
      (
        await extensionRequest(`/api/extension/applications/${id}/unsubmit`, {
          token,
          method: "POST",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await extensionRequest("/api/extension/applications/missing/unsubmit", {
          token,
          method: "POST",
        })
      ).status,
    ).toBe(404);

    expect(
      (await app.request(`/api/applications/${id}/submitted`, { method: "POST" })).status,
    ).toBe(200);
    const webUnsubmit = await app.request(`/api/applications/${id}/unsubmit`, { method: "POST" });
    expect(webUnsubmit.status).toBe(200);
    const detail = ApplicationDetailSchema.parse(await webUnsubmit.json());
    expect(detail.application).toMatchObject({
      status: "needs_input",
      submittedAt: null,
    });
    const fieldKey = detail.fields[0]?.field.key;
    expect(fieldKey).toBeTruthy();
    const edit = await app.request(
      `/api/applications/${id}/fields/${encodeURIComponent(fieldKey as string)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: { kind: "text", text: "Alexander" } }),
      },
    );
    expect(edit.status).toBe(200);
  });
});
