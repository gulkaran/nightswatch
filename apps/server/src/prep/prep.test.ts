import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ExtensionPairingCodeSchema,
  ExtensionPrepCaptureResponseSchema,
  ExtensionPrepLookupResponseSchema,
  ImportLeetCodeResponseSchema,
  PREP_NODE_TYPES,
  PREP_ROOT_PAGE_IDS,
  PairExtensionResponseSchema,
  PrepCatalogResponseSchema,
  PrepDiagramResponseSchema,
  PrepPageDetailSchema,
  PrepTrackIndexResponseSchema,
  type SseEvent,
} from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";
import {
  ALL_CATALOG_COMPANIES,
  ALL_CATALOG_LISTS,
  ALL_CATALOG_PATTERNS,
  ALL_CATALOG_PROBLEMS,
  ensurePrepRootPages,
  fetchLeetCodeQuestion,
  lookupCatalogProblem,
  sanitizeProblemHtml,
} from "./index.js";

const EXTENSION_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function createPrepHarness(
  options: { seed?: "fresh" | "manual-review"; fetchImpl?: typeof fetch } = {},
) {
  const handle = openTestDatabase();
  if (options.seed) {
    seedTestScenario(handle.db, handle.sqlite, options.seed);
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-prep-test-"));
  cleanups.push(() => {
    handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const eventBus = new EventBus();
  const events: SseEvent[] = [];
  eventBus.subscribe((event) => events.push(event));

  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    auth: { mode: "local" },
    webDistDir: "/tmp/nightswatch-nonexistent-web-dist",
    extensionId: null,
    submitUrlRewrites: [],
  };

  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    heartbeatIntervalMs: 60_000,
    fetchImpl: options.fetchImpl,
    providerWhichImpl: () => null,
  });
  cleanups.push(() => app.drainQueues());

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

  const pairExtensionClient = async () => {
    const issued = await app.request("/api/connections/extensions/pairing-code", {
      method: "POST",
    });
    expect(issued.status).toBe(201);
    const { code } = ExtensionPairingCodeSchema.parse(await issued.json());
    const paired = await extensionRequest("/api/extension/pair", {
      body: { code, deviceName: "Chrome Prep Test" },
    });
    expect(paired.status).toBe(201);
    return PairExtensionResponseSchema.parse(await paired.json()).token;
  };

  return { app, handle, events, extensionRequest, pairExtensionClient };
}

function jsonRequest(
  app: ReturnType<typeof createApp>,
  route: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
) {
  return app.request(route, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("prep root seeding and scenarios", () => {
  it("idempotently seeds DSA and System Design root pages on database open", async () => {
    const { app, handle } = createPrepHarness();

    const dsaRes = await app.request(`/api/prep/pages/${PREP_ROOT_PAGE_IDS.dsa}`);
    expect(dsaRes.status).toBe(200);
    const dsaRoot = PrepPageDetailSchema.parse(await dsaRes.json());
    expect(dsaRoot.page).toMatchObject({
      id: PREP_ROOT_PAGE_IDS.dsa,
      track: "dsa",
      isRoot: true,
      title: "DSA",
      parentId: null,
    });
    expect(dsaRoot.ancestors).toEqual([]);

    // Customizing root doc survives re-running ensurePrepRootPages.
    const patchRes = await jsonRequest(app, `/api/prep/pages/${PREP_ROOT_PAGE_IDS.dsa}`, "PATCH", {
      doc: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "My DSA Roadmap" }] }],
      },
    });
    expect(patchRes.status).toBe(200);

    ensurePrepRootPages(handle.db);
    const afterRes = await app.request(`/api/prep/pages/${PREP_ROOT_PAGE_IDS.dsa}`);
    const afterRoot = PrepPageDetailSchema.parse(await afterRes.json());
    expect(afterRoot.doc.content[0]?.content?.[0]?.text).toBe("My DSA Roadmap");

    const sdRes = await app.request(`/api/prep/pages/${PREP_ROOT_PAGE_IDS.system_design}`);
    expect(sdRes.status).toBe(200);
    expect(PrepPageDetailSchema.parse(await sdRes.json()).page).toMatchObject({
      id: PREP_ROOT_PAGE_IDS.system_design,
      track: "system_design",
      isRoot: true,
      title: "System Design",
    });
  });

  it("seeds realistic DSA and System Design pages in manual-review scenario", async () => {
    const { app } = createPrepHarness({ seed: "manual-review" });

    const dsaTrack = PrepTrackIndexResponseSchema.parse(
      await (await app.request("/api/prep/tracks/dsa")).json(),
    );
    expect(dsaTrack.pages.map((p) => p.title).sort()).toEqual(["LRU Cache", "Two Sum"]);
    expect(dsaTrack.root.children).toHaveLength(2);
    const linkedIds = dsaTrack.root.doc.content
      .filter((node) => node.type === PREP_NODE_TYPES.childPage)
      .map((node) => node.attrs?.pageId);
    expect(linkedIds).toEqual(["prep-seed-two-sum", "prep-seed-lru-cache"]);

    const sdTrack = PrepTrackIndexResponseSchema.parse(
      await (await app.request("/api/prep/tracks/system_design")).json(),
    );
    expect(sdTrack.pages).toHaveLength(1);
    expect(sdTrack.pages[0]?.title).toBe("URL Shortener");
    expect(sdTrack.pages[0]?.icon).toBe("🔗");
    const sdDetail = PrepPageDetailSchema.parse(
      await (await app.request(`/api/prep/pages/${sdTrack.pages[0]?.id}`)).json(),
    );
    expect(sdDetail.diagrams).toHaveLength(1);

    // Custom icon updates persist on System Design pages, while DSA pages stay null.
    const iconPatched = PrepPageDetailSchema.parse(
      await (
        await app.request(`/api/prep/pages/${sdDetail.page.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ icon: "⚡" }),
        })
      ).json(),
    );
    expect(iconPatched.page.icon).toBe("⚡");

    const dsaIconAttempt = PrepPageDetailSchema.parse(
      await (
        await app.request("/api/prep/pages/prep-seed-two-sum", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ icon: "⚡" }),
        })
      ).json(),
    );
    expect(dsaIconAttempt.page.icon).toBeNull();
    expect(JSON.parse(sdDetail.diagrams[0]?.sceneJson ?? "{}")).toMatchObject({
      type: "excalidraw",
      version: 2,
    });
  });
});

describe("NeetCode catalog and HTML sanitization", () => {
  it("loads the normalized NeetCode catalog and resolves LeetCode, NeetCode, and title aliases", async () => {
    expect(ALL_CATALOG_PROBLEMS.length).toBeGreaterThanOrEqual(400);
    expect(ALL_CATALOG_PATTERNS).toContain("Arrays & Hashing");
    expect(ALL_CATALOG_LISTS).toEqual(["Blind 75", "NeetCode 150", "NeetCode All"]);
    expect(ALL_CATALOG_COMPANIES).toContain("Google");
    expect(ALL_CATALOG_COMPANIES).toContain("Stripe");

    const byLeetcode = lookupCatalogProblem("contains-duplicate");
    const byNeetcode = lookupCatalogProblem("duplicate-integer");
    const byTitle = lookupCatalogProblem("Contains Duplicate");
    const byCode = lookupCatalogProblem("0217-contains-duplicate");

    expect(byLeetcode).not.toBeNull();
    expect(byNeetcode?.slug).toBe("contains-duplicate");
    expect(byTitle?.slug).toBe("contains-duplicate");
    expect(byCode?.slug).toBe("contains-duplicate");
    expect(byLeetcode?.leetcodeNumber).toBe(217);
    expect(byLeetcode?.lists).toEqual(["Blind 75", "NeetCode 150", "NeetCode All"]);
    expect(byLeetcode?.companies.length).toBeGreaterThan(0);

    const { app } = createPrepHarness({ seed: "manual-review" });
    const res = await app.request(
      "/api/prep/catalog?list=Blind%2075&pattern=Arrays%20%26%20Hashing&q=two%20sum",
    );
    expect(res.status).toBe(200);
    const payload = PrepCatalogResponseSchema.parse(await res.json());
    expect(payload.problems).toHaveLength(1);
    expect(payload.problems[0]).toMatchObject({
      slug: "two-sum",
      leetcodeNumber: 1,
      existingPageId: "prep-seed-two-sum",
    });

    const limitedRes = await app.request("/api/prep/catalog?list=NeetCode%20150&limit=5");
    expect(limitedRes.status).toBe(200);
    expect(PrepCatalogResponseSchema.parse(await limitedRes.json()).problems).toHaveLength(5);
  });

  it("sanitizes dangerous HTML tags, event handlers, and non-https URLs while keeping safe markup", () => {
    const dirty = `
      <p onclick="alert(1)">Find <code>a &lt; b</code> in <strong>nums</strong>.</p>
      <script>window.pwned = true;</script>
      <style>body { display: none; }</style>
      <iframe src="https://evil.example/frame"></iframe>
      <object data="x"></object>
      <embed src="y">
      <form action="https://evil.example"><input type="text"></form>
      <pre><strong>Input:</strong> nums = [1, 2]<script>evil()</script></pre>
      <a href="javascript:alert(1)" onmouseover="evil()">Bad Link</a>
      <a href="https://leetcode.com/problems/two-sum/" onclick="evil()">Good Link</a>
      <img src="javascript:alert(1)" onerror="evil()">
      <img src="http://insecure.example/a.png">
      <img src="https://assets.leetcode.com/uploads/diagram.png" alt="Graph" width="320" onerror="evil()">
    `;

    const clean = sanitizeProblemHtml(dirty);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("window.pwned");
    expect(clean).not.toContain("<style");
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("<object");
    expect(clean).not.toContain("<embed");
    expect(clean).not.toContain("<form");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("onmouseover");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("http://insecure.example");
    expect(clean).toContain("<p>Find <code>a &lt; b</code> in <strong>nums</strong>.</p>");
    expect(clean).toContain("<pre><strong>Input:</strong> nums = [1, 2]</pre>");
    expect(clean).toContain("Bad Link");
    expect(clean).toContain(
      '<a href="https://leetcode.com/problems/two-sum/" target="_blank" rel="noopener noreferrer">Good Link</a>',
    );
    expect(clean).toContain(
      '<img src="https://assets.leetcode.com/uploads/diagram.png" alt="Graph" width="320">',
    );
  });
});

describe("prep pages, FTS5 search, filters, and diagrams", () => {
  it("supports nested page CRUD, parent child-page linking/unlinking, starter templates, and root delete guard", async () => {
    const { app, events } = createPrepHarness();

    // Create a folder under System Design root, then a nested page with starter template.
    const folderRes = await jsonRequest(app, "/api/prep/pages", "POST", {
      parentId: PREP_ROOT_PAGE_IDS.system_design,
      title: "Storage Systems",
      patterns: ["Distributed Systems", "distributed systems"],
      companies: ["Stripe", "stripe"],
    });
    expect(folderRes.status).toBe(201);
    const folder = PrepPageDetailSchema.parse(await folderRes.json());
    expect(folder.page.track).toBe("system_design");
    expect(folder.page.patterns).toEqual(["Distributed Systems"]);
    expect(folder.page.companies).toEqual(["Stripe"]);
    expect(events.at(-1)).toMatchObject({
      type: "prep.updated",
      pageId: folder.page.id,
      track: "system_design",
    });

    // Parent root doc should have the prepChildPage node linked.
    const rootAfterCreate = PrepPageDetailSchema.parse(
      await (await app.request(`/api/prep/pages/${PREP_ROOT_PAGE_IDS.system_design}`)).json(),
    );
    expect(
      rootAfterCreate.doc.content.some(
        (node) => node.type === PREP_NODE_TYPES.childPage && node.attrs?.pageId === folder.page.id,
      ),
    ).toBe(true);

    // Create nested page with System Design starter template + blank diagram.
    const childRes = await jsonRequest(app, "/api/prep/pages", "POST", {
      parentId: folder.page.id,
      title: "Distributed Rate Limiter",
      status: "in_progress",
      withStarterTemplate: true,
    });
    expect(childRes.status).toBe(201);
    const child = PrepPageDetailSchema.parse(await childRes.json());
    expect(child.page.track).toBe("system_design");
    expect(child.ancestors.map((a) => a.id)).toEqual([
      PREP_ROOT_PAGE_IDS.system_design,
      folder.page.id,
    ]);
    expect(child.diagrams).toHaveLength(1);
    expect(
      child.doc.content.some(
        (node) =>
          node.type === PREP_NODE_TYPES.diagram && node.attrs?.diagramId === child.diagrams[0]?.id,
      ),
    ).toBe(true);

    // Update page doc & metadata.
    const updatedRes = await jsonRequest(app, `/api/prep/pages/${child.page.id}`, "PATCH", {
      title: "Token Bucket Rate Limiter",
      status: "solved",
      patterns: ["Rate Limiting", "Redis"],
      companies: ["Stripe", "Cloudflare"],
      doc: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Use sliding window counters in Redis Lua scripts." }],
          },
        ],
      },
    });
    expect(updatedRes.status).toBe(200);
    const updated = PrepPageDetailSchema.parse(await updatedRes.json());
    expect(updated.page.title).toBe("Token Bucket Rate Limiter");
    expect(updated.page.status).toBe("solved");

    // Cannot delete root pages.
    const deleteRootRes = await jsonRequest(
      app,
      `/api/prep/pages/${PREP_ROOT_PAGE_IDS.system_design}`,
      "DELETE",
    );
    expect(deleteRootRes.status).toBe(400);

    // Deleting child unlinks it from folder doc and cascades its diagram.
    const deleteChildRes = await jsonRequest(app, `/api/prep/pages/${child.page.id}`, "DELETE");
    expect(deleteChildRes.status).toBe(204);

    const folderAfterDelete = PrepPageDetailSchema.parse(
      await (await app.request(`/api/prep/pages/${folder.page.id}`)).json(),
    );
    expect(folderAfterDelete.children).toEqual([]);
    expect(
      folderAfterDelete.doc.content.some(
        (node) => node.type === PREP_NODE_TYPES.childPage && node.attrs?.pageId === child.page.id,
      ),
    ).toBe(false);
    expect((await app.request(`/api/prep/pages/${child.page.id}`)).status).toBe(404);
  });

  it("queries FTS5 searchText and applies case-insensitive filters while preserving full track facets", async () => {
    const { app } = createPrepHarness({ seed: "manual-review" });

    // Search body prose stored in search_text via FTS5.
    const ftsRes = await app.request("/api/prep/tracks/dsa?q=sentinel");
    expect(ftsRes.status).toBe(200);
    const ftsPayload = PrepTrackIndexResponseSchema.parse(await ftsRes.json());
    expect(ftsPayload.pages.map((p) => p.title)).toEqual(["LRU Cache"]);
    // Facets are computed across all non-root pages in the track.
    expect(ftsPayload.facets.patterns).toContain("Arrays & Hashing");
    expect(ftsPayload.facets.patterns).toContain("Linked List");

    // Combined case-insensitive filters.
    const filteredRes = await app.request(
      "/api/prep/tracks/dsa?pattern=arrays%20%26%20hashing&company=google&difficulty=easy&status=solved&list=blind%2075",
    );
    expect(filteredRes.status).toBe(200);
    const filtered = PrepTrackIndexResponseSchema.parse(await filteredRes.json());
    expect(filtered.pages.map((p) => p.title)).toEqual(["Two Sum"]);

    // Deleting a page removes it from FTS5 as well.
    expect((await jsonRequest(app, "/api/prep/pages/prep-seed-lru-cache", "DELETE")).status).toBe(
      204,
    );
    const afterDeleteFts = PrepTrackIndexResponseSchema.parse(
      await (await app.request("/api/prep/tracks/dsa?q=sentinel")).json(),
    );
    expect(afterDeleteFts.pages).toEqual([]);
  });

  it("supports diagram CRUD and publishes prep.updated events", async () => {
    const { app, events } = createPrepHarness({ seed: "manual-review" });
    const pageId = "prep-seed-url-shortener";

    const createRes = await jsonRequest(app, `/api/prep/pages/${pageId}/diagrams`, "POST", {
      title: "Write Path Sequence",
    });
    expect(createRes.status).toBe(201);
    const { diagram } = PrepDiagramResponseSchema.parse(await createRes.json());
    expect(diagram.title).toBe("Write Path Sequence");
    expect(events.at(-1)).toMatchObject({
      type: "prep.updated",
      pageId,
      track: "system_design",
    });

    const invalidScene = await jsonRequest(app, `/api/prep/diagrams/${diagram.id}`, "PATCH", {
      sceneJson: "not json",
    });
    expect(invalidScene.status).toBe(400);

    const nextScene = JSON.stringify({
      type: "excalidraw",
      version: 2,
      elements: [{ id: "rect-1", type: "rectangle" }],
    });
    const patchRes = await jsonRequest(app, `/api/prep/diagrams/${diagram.id}`, "PATCH", {
      title: "Updated Write Path",
      sceneJson: nextScene,
      svgPreview: "<svg></svg>",
    });
    expect(patchRes.status).toBe(200);
    const updated = PrepDiagramResponseSchema.parse(await patchRes.json()).diagram;
    expect(updated.title).toBe("Updated Write Path");
    expect(updated.sceneJson).toBe(nextScene);
    expect(updated.svgPreview).toBe("<svg></svg>");

    const deleteRes = await jsonRequest(app, `/api/prep/diagrams/${diagram.id}`, "DELETE");
    expect(deleteRes.status).toBe(204);
    expect(events.at(-1)).toMatchObject({
      type: "prep.updated",
      pageId,
      track: "system_design",
    });

    const detail = PrepPageDetailSchema.parse(
      await (await app.request(`/api/prep/pages/${pageId}`)).json(),
    );
    expect(detail.diagrams.some((d) => d.id === diagram.id)).toBe(false);
  });
});

describe("LeetCode GraphQL import", () => {
  it("imports a problem via GraphQL + catalog enrichment, sanitizes HTML, and is idempotent across URL aliases", async () => {
    let fetchCount = 0;
    const fetchImpl: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          data: {
            question: {
              questionFrontendId: "217",
              title: "Contains Duplicate",
              titleSlug: "contains-duplicate",
              difficulty: "Easy",
              topicTags: [
                { name: "Array", slug: "array" },
                { name: "Hash Table", slug: "hash-table" },
              ],
              content:
                '<p>Return true if any value appears twice.</p><script>alert("xss")</script>',
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const { app, events } = createPrepHarness({ fetchImpl });

    const firstRes = await jsonRequest(app, "/api/prep/import/leetcode", "POST", {
      urlOrSlug: "https://neetcode.io/problems/duplicate-integer",
    });
    expect(firstRes.status).toBe(201);
    const first = ImportLeetCodeResponseSchema.parse(await firstRes.json());
    expect(first.created).toBe(true);
    expect(first.page.page.title).toBe("Contains Duplicate");
    expect(first.page.page.leetcodeNumber).toBe(217);
    expect(first.page.page.patterns).toEqual(["Arrays & Hashing", "Array", "Hash Table"]);
    expect(first.page.page.companies.length).toBeGreaterThan(0);
    expect(first.page.dsaMeta?.externalSlug).toBe("contains-duplicate");
    expect(first.page.dsaMeta?.problemHtml).toBe("<p>Return true if any value appears twice.</p>");
    expect(first.page.dsaMeta?.lists).toEqual(["Blind 75", "NeetCode 150", "NeetCode All"]);
    expect(events.filter((e) => e.type === "prep.updated")).toHaveLength(1);

    // Re-importing using the LeetCode URL returns the same page without re-fetching.
    const secondRes = await jsonRequest(app, "/api/prep/import/leetcode", "POST", {
      urlOrSlug: "https://leetcode.com/problems/contains-duplicate/description/",
    });
    expect(secondRes.status).toBe(200);
    const second = ImportLeetCodeResponseSchema.parse(await secondRes.json());
    expect(second.created).toBe(false);
    expect(second.page.page.id).toBe(first.page.page.id);
    expect(fetchCount).toBe(1);
    expect(events.filter((e) => e.type === "prep.updated")).toHaveLength(1);
  });

  it("handles paid-only responses, catalog fallback on 403/429, and typed errors for unknown slugs", async () => {
    const fetchImpl: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        variables?: { titleSlug?: string };
      };
      const slug = payload.variables?.titleSlug;
      if (slug === "encode-and-decode-strings") {
        return new Response(
          JSON.stringify({
            data: {
              question: {
                questionFrontendId: "271",
                title: "Encode and Decode Strings",
                titleSlug: "encode-and-decode-strings",
                difficulty: "Medium",
                topicTags: [{ name: "String", slug: "string" }],
                content: null,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (slug === "valid-anagram" || slug === "rate-limited-unknown-slug") {
        return new Response("Too Many Requests", { status: 429 });
      }
      return new Response(JSON.stringify({ data: { question: null } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const paidQuestion = await fetchLeetCodeQuestion("encode-and-decode-strings", fetchImpl);
    expect(paidQuestion.paidOnly).toBe(true);
    expect(paidQuestion.problemHtml).toBeNull();

    const { app } = createPrepHarness({ fetchImpl });

    // Paid-only catalog problem imports cleanly with null problemHtml.
    const paidRes = await jsonRequest(app, "/api/prep/import/leetcode", "POST", {
      urlOrSlug: "encode-and-decode-strings",
    });
    expect(paidRes.status).toBe(201);
    const paid = ImportLeetCodeResponseSchema.parse(await paidRes.json());
    expect(paid.page.page.title).toBe("Encode and Decode Strings");
    expect(paid.page.dsaMeta?.problemHtml).toBeNull();
    expect(paid.page.dsaMeta?.leetcodeNumber).toBe(271);

    // Rate-limited catalog problem still imports via catalog fallback.
    const fallbackRes = await jsonRequest(app, "/api/prep/import/leetcode", "POST", {
      urlOrSlug: "valid-anagram",
    });
    expect(fallbackRes.status).toBe(201);
    const fallback = ImportLeetCodeResponseSchema.parse(await fallbackRes.json());
    expect(fallback.page.page.title).toBe("Valid Anagram");
    expect(fallback.page.page.leetcodeNumber).toBe(242);

    // Non-catalog rate-limited problem returns 502; unknown slug returns 404.
    const upstreamRes = await jsonRequest(app, "/api/prep/import/leetcode", "POST", {
      urlOrSlug: "rate-limited-unknown-slug",
    });
    expect(upstreamRes.status).toBe(502);

    const notFoundRes = await jsonRequest(app, "/api/prep/import/leetcode", "POST", {
      urlOrSlug: "definitely-not-a-real-leetcode-slug",
    });
    expect(notFoundRes.status).toBe(404);
  });
});

describe("extension prep lookup and capture API", () => {
  it("guards extension prep routes, resolves aliases, creates a page, and appends revisit notes with SSE updates", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            question: {
              questionFrontendId: "217",
              title: "Contains Duplicate",
              titleSlug: "contains-duplicate",
              difficulty: "Easy",
              topicTags: [{ name: "Hash Table", slug: "hash-table" }],
              content:
                "<p>Given an integer array <code>nums</code>, return true if duplicates exist.</p>",
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const { app, events, extensionRequest, pairExtensionClient } = createPrepHarness({ fetchImpl });

    // Auth and origin guards apply.
    expect(
      (
        await extensionRequest("/api/extension/prep/lookup", {
          body: {
            source: "leetcode",
            slug: "contains-duplicate",
            url: "https://leetcode.com/problems/contains-duplicate/",
          },
        })
      ).status,
    ).toBe(401);

    const token = await pairExtensionClient();
    expect(
      (
        await extensionRequest("/api/extension/prep/lookup", {
          token,
          origin: "https://leetcode.com",
          body: {
            source: "leetcode",
            slug: "contains-duplicate",
            url: "https://leetcode.com/problems/contains-duplicate/",
          },
        })
      ).status,
    ).toBe(403);

    // Lookup via NeetCode alias slug suggests canonical title/tags/lists.
    const lookupRes = await extensionRequest("/api/extension/prep/lookup", {
      token,
      body: {
        source: "neetcode",
        slug: "duplicate-integer",
        url: "https://neetcode.io/problems/duplicate-integer",
        title: "Duplicate Integer",
      },
    });
    expect(lookupRes.status).toBe(200);
    const lookup = ExtensionPrepLookupResponseSchema.parse(await lookupRes.json());
    expect(lookup.existingPageId).toBeNull();
    expect(lookup.suggestedTitle).toBe("Contains Duplicate");
    expect(lookup.leetcodeNumber).toBe(217);
    expect(lookup.suggestedPatterns).toContain("Arrays & Hashing");
    expect(lookup.suggestedLists).toEqual(["Blind 75", "NeetCode 150", "NeetCode All"]);
    expect(lookup.knownPatterns).toContain("Arrays & Hashing");
    expect(lookup.knownCompanies).toContain("Google");

    // Capture new problem without problemHtml -> enriches from LeetCode GraphQL.
    const firstCaptureRes = await extensionRequest("/api/extension/prep/capture", {
      token,
      body: {
        source: "neetcode",
        slug: "duplicate-integer",
        url: "https://neetcode.io/problems/duplicate-integer",
        title: "Contains Duplicate",
        solutionCode: "def hasDuplicate(nums):\n    return len(set(nums)) < len(nums)",
        language: "python",
        notesMarkdown: "- Hash set membership check is O(1) average.",
        patterns: ["Hash Set"],
        companies: ["Stripe"],
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
      },
    });
    expect(firstCaptureRes.status).toBe(201);
    const firstCapture = ExtensionPrepCaptureResponseSchema.parse(await firstCaptureRes.json());
    expect(firstCapture.created).toBe(true);
    expect(firstCapture.pagePath).toBe(`/prep/${firstCapture.pageId}`);
    expect(events.at(-1)).toMatchObject({
      type: "prep.updated",
      pageId: firstCapture.pageId,
      track: "dsa",
    });

    // Verify created page respects exact submitted tags (without re-injecting removed catalog tags).
    const createdDetail = PrepPageDetailSchema.parse(
      await (await app.request(`/api/prep/pages/${firstCapture.pageId}`)).json(),
    );
    expect(createdDetail.page.status).toBe("solved");
    expect(createdDetail.dsaMeta?.externalSlug).toBe("contains-duplicate");
    expect(createdDetail.dsaMeta?.problemHtml).toContain("return true if duplicates exist");
    expect(createdDetail.page.patterns).toEqual(["Hash Set"]);
    expect(createdDetail.page.companies).toEqual(["Stripe"]);

    // Lookup now returns the existing page metadata.
    const lookupAfter = ExtensionPrepLookupResponseSchema.parse(
      await (
        await extensionRequest("/api/extension/prep/lookup", {
          token,
          body: {
            source: "leetcode",
            slug: "contains-duplicate",
            url: "https://leetcode.com/problems/contains-duplicate/",
          },
        })
      ).json(),
    );
    expect(lookupAfter.existingPageId).toBe(firstCapture.pageId);
    expect(lookupAfter.existingTimeComplexity).toBe("O(n)");
    expect(lookupAfter.existingSpaceComplexity).toBe("O(n)");

    // Second capture appends revisit notes, replaces tags with user's exact selection, and clears spaceComplexity when null.
    const secondCaptureRes = await extensionRequest("/api/extension/prep/capture", {
      token,
      body: {
        source: "leetcode",
        slug: "contains-duplicate",
        url: "https://leetcode.com/problems/contains-duplicate/",
        title: "Contains Duplicate",
        solutionCode:
          "class Solution:\n    def containsDuplicate(self, nums): return len(set(nums)) != len(nums)",
        language: "python",
        notesMarkdown: "- Sorting alternative uses O(1) extra space in O(n log n) time.",
        patterns: ["Sorting"],
        companies: ["Databricks"],
        spaceComplexity: null,
        status: "revisit",
      },
    });
    expect(secondCaptureRes.status).toBe(200);
    const secondCapture = ExtensionPrepCaptureResponseSchema.parse(await secondCaptureRes.json());
    expect(secondCapture.created).toBe(false);
    expect(secondCapture.pageId).toBe(firstCapture.pageId);
    expect(events.filter((e) => e.type === "prep.updated")).toHaveLength(2);

    const revisitedDetail = PrepPageDetailSchema.parse(
      await (await app.request(`/api/prep/pages/${firstCapture.pageId}`)).json(),
    );
    expect(revisitedDetail.page.status).toBe("revisit");
    expect(revisitedDetail.page.patterns).toEqual(["Sorting"]);
    expect(revisitedDetail.page.companies).toEqual(["Databricks"]);
    expect(revisitedDetail.dsaMeta?.timeComplexity).toBe("O(n)");
    expect(revisitedDetail.dsaMeta?.spaceComplexity).toBeNull();
    expect(revisitedDetail.dsaMeta?.solutionCode).toContain("containsDuplicate");

    // Both original notes and revisit notes are preserved in the ProseMirror document.
    const serializedDoc = JSON.stringify(revisitedDetail.doc);
    expect(serializedDoc).toContain("Hash set membership check is O(1) average.");
    expect(serializedDoc).toContain("Sorting alternative uses O(1) extra space");
  });
});
