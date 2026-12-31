import fs from "node:fs";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  OnboardingAgentsResponseSchema,
  OnboardingStateResponseSchema,
  ReplaceBaseResumeResponseSchema,
  SettingsResponseSchema,
  type SseEvent,
} from "@nightswatch/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../config.js";
import { getBaseResumeDoc, listKnowledgeDocs } from "../db/knowledge-repo.js";
import { searchKnowledgeDocs } from "../db/knowledge-search.js";
import { saveOnboardingResumeSource } from "../db/queries.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";
import type { AgenticProviderRunner, StructuredProviderRunner } from "../providers/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { upsertStagePrompt } from "../settings/index.js";
import { runOnboardingResumeConversion } from "./convert-resume.js";
import { createOnboardingAgentsManager } from "./manager.js";
import { runOnboardingProfileResearch } from "./research-profile.js";
import {
  type ResearchPage,
  extractResearchHtml,
  publicResearchAddress,
  publicResearchUrl,
} from "./research-web.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-onboarding-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("research-web SSRF & HTML extraction", () => {
  it("accepts public https URLs and rejects private/localhost/http URLs", () => {
    expect(publicResearchUrl("https://github.com/octocat?utm_source=test")?.href).toBe(
      "https://github.com/octocat",
    );
    expect(publicResearchUrl("http://github.com/octocat")).toBeNull();
    expect(publicResearchUrl("https://localhost/admin")).toBeNull();
    expect(publicResearchUrl("https://127.0.0.1/secret")).toBeNull();
    expect(publicResearchUrl("https://user:pass@github.com/octocat")).toBeNull();

    expect(publicResearchAddress("93.184.216.34")).toBe(true);
    expect(publicResearchAddress("127.0.0.1")).toBe(false);
    expect(publicResearchAddress("10.0.0.1")).toBe(false);
    expect(publicResearchAddress("192.168.1.5")).toBe(false);
    expect(publicResearchAddress("169.254.169.254")).toBe(false);
    expect(publicResearchAddress("::1")).toBe(false);
    expect(publicResearchAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe(true);
  });

  it("extracts readable text, title, blog links, and heading hints from HTML", () => {
    const html = `<!doctype html>
      <html>
        <head><title>Jordan Lee — Portfolio</title></head>
        <body>
          <script>window.secret = 1;</script>
          <h1>Featured Work</h1>
          <p>Built a distributed tracing engine in Rust.</p>
          <a href="/projects/tracer">Tracer Case Study</a>
          <a href="https://blog.jordanlee.dev">My Blog</a>
        </body>
      </html>`;
    const page = extractResearchHtml(html, "https://jordanlee.dev/");
    expect(page.title).toBe("Jordan Lee — Portfolio");
    expect(page.text).toContain("distributed tracing engine in Rust");
    expect(page.text).not.toContain("window.secret");
    expect(page.links).toContain("https://jordanlee.dev/projects/tracer");
    expect(page.blogLinks).toContain("https://blog.jordanlee.dev/");
    expect(page.linkHints?.["https://jordanlee.dev/projects/tracer"]).toEqual({
      label: "Tracer Case Study",
      heading: "Featured Work",
    });
  });
});

describe("Onboarding resume conversion & profile research agents", () => {
  it("converts uploaded resume to template.tex format, validates PDF, and broadcasts SSE updates", async () => {
    const dataDir = createTempDir();
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      saveOnboardingResumeSource(handle.db, {
        title: "Jordan_Lee_Resume.pdf",
        rawText:
          "Jordan Lee\njordan@example.com | https://github.com/jordanlee\nSenior Engineer at Acme Corp — Reduced p99 latency by 42%.",
        links: [{ label: "GitHub", url: "https://github.com/jordanlee" }],
      });

      const convertedDoc = {
        header: {
          name: "Jordan Lee",
          phone: "415-555-0199",
          email: "jordan@example.com",
          github: "https://github.com/jordanlee",
        },
        experience: [
          {
            id: "exp-1",
            company: "Acme Corp",
            location: "San Francisco, CA",
            roles: [
              {
                id: "role-1",
                title: "Senior Engineer",
                dates: "2022 -- Present",
                bullets: [{ id: "b1", text: "Reduced p99 latency by **42%**." }],
              },
            ],
          },
        ],
        projects: [],
        education: [],
        skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript", "Go"] }],
      };
      const mockPdf = buildTestPdf([
        [{ text: "Jordan Lee - Senior Engineer at Acme Corp", x: 72, y: 720 }],
      ]);

      const agenticRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          expect(req.strippedHarness).toBe(true);
          expect(req.mcpServer.approvedTools).toEqual(["apply_resume_document"]);
          await writeFile(
            path.join(req.runDir, "resume.json"),
            JSON.stringify(convertedDoc, null, 2),
            "utf8",
          );
          await writeFile(path.join(req.runDir, "resume.pdf"), mockPdf);
          return {
            provider: req.provider,
            model: req.model ?? "claude-sonnet-4-6",
            finalText: "Converted resume to structured ResumeDocument. 1 page, 97% fill.",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 1200,
            exitCode: 0,
          };
        },
      };

      const run = await runOnboardingResumeConversion({
        db: handle.db,
        dataDir,
        eventBus,
        provider: "claude",
        model: "claude-sonnet-4-6",
        agenticRunner,
        providerWhichImpl: () => null,
        tectonicBin: "/usr/bin/true",
        validateFinalTex: async () => ({
          metrics: {
            ok: true,
            pageCount: 1,
            fillPct: 97.4,
            remainingHeightPt: 18,
            remainingLines: 1,
            overflowLines: 0,
            overfullBoxes: [],
            marginIssues: [],
            overlappingText: false,
            errors: [],
            hint: "PASS: 1 page, 97.4% filled, clean margins and layout.",
          },
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 250,
            pageCount: 1,
            fillPct: 97.4,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        }),
      });

      expect(run.status).toBe("succeeded");
      expect(run.provider).toBe("claude");
      expect(run.pdfAvailable).toBe(true);
      expect(run.doneLabel).toContain("97% fill");

      const baseResume = getBaseResumeDoc(handle.db);
      expect(baseResume?.title).toBe("Jordan_Lee_Resume.pdf");
      expect(baseResume?.content).toContain('"Jordan Lee"');
      expect(fs.existsSync(path.join(dataDir, "resumes", "base-resume.pdf"))).toBe(true);
      expect(events.some((e) => e.type === "onboarding.agent_updated")).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("crawls GitHub, handles LinkedIn authwall, crawls portfolio & blog, indexes FTS5, and extracts contact suggestions", async () => {
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      const rawText = [
        "Jordan Lee",
        "San Francisco, CA | jordan@example.com | +1 415 555 0199",
        "github.com/jordanlee | linkedin.com/in/jordanlee | https://jordanlee.dev",
        "Projects: Built Tracer observability engine.",
      ].join("\n");

      saveOnboardingResumeSource(handle.db, {
        title: "Jordan_Lee_Resume.pdf",
        rawText,
        links: [
          { label: "GitHub", url: "https://github.com/jordanlee" },
          { label: "LinkedIn", url: "https://linkedin.com/in/jordanlee" },
          { label: "Portfolio", url: "https://jordanlee.dev" },
        ],
      });

      const pages: Record<string, ResearchPage> = {
        "https://api.github.com/users/jordanlee": {
          url: "https://api.github.com/users/jordanlee",
          text: JSON.stringify({
            login: "jordanlee",
            type: "User",
            name: "Jordan Lee",
            bio: "Systems & frontend engineer",
            location: "San Francisco, CA",
          }),
          links: [],
        },
        "https://github.com/jordanlee": {
          url: "https://github.com/jordanlee",
          text: "Pinned repositories: tracer",
          links: ["https://github.com/jordanlee/tracer"],
        },
        "https://api.github.com/users/jordanlee/repos?sort=updated&per_page=100&page=1": {
          url: "https://api.github.com/users/jordanlee/repos?sort=updated&per_page=100&page=1",
          text: JSON.stringify([
            {
              name: "tracer",
              description: "Low-overhead distributed tracer",
              owner: { login: "jordanlee" },
              fork: false,
              archived: false,
            },
          ]),
          links: [],
        },
        "https://api.github.com/repos/jordanlee/tracer/readme": {
          url: "https://api.github.com/repos/jordanlee/tracer/readme",
          text: JSON.stringify({
            encoding: "utf8",
            content:
              "# Tracer\nDesigned and shipped a zero-allocation span collector handling 120K spans/sec.",
          }),
          links: [],
        },
        "https://linkedin.com/in/jordanlee": {
          url: "https://linkedin.com/in/jordanlee",
          text: "Sign in to view Jordan Lee's full profile - authwall",
          links: [],
        },
        "https://jordanlee.dev/": {
          url: "https://jordanlee.dev/",
          title: "Jordan Lee",
          text: "Welcome to Jordan Lee's engineering portfolio.",
          links: ["https://jordanlee.dev/projects/tracer", "https://blog.jordanlee.dev/"],
          blogLinks: ["https://blog.jordanlee.dev/"],
          linkHints: {
            "https://jordanlee.dev/projects/tracer": {
              label: "Tracer Case Study",
              heading: "Projects",
            },
            "https://blog.jordanlee.dev/": { label: "My Blog", heading: "Writing" },
          },
        },
        "https://jordanlee.dev/projects/tracer": {
          url: "https://jordanlee.dev/projects/tracer",
          title: "How I built Tracer",
          text: "Cut trace ingestion memory by 58% by replacing JSON buffers with ring buffers.",
          links: [],
        },
        "https://blog.jordanlee.dev/": {
          url: "https://blog.jordanlee.dev/",
          title: "Engineering Notes",
          text: "Notes on high-throughput browser rendering and local-first SQLite.",
          links: [],
        },
      };

      const structuredRunner: StructuredProviderRunner = {
        async runStructured(req) {
          const input = JSON.parse(req.userPrompt) as {
            sources: Array<{ id: string; text: string }>;
          };
          const readmeSource = input.sources.find((s) => s.text.includes("zero-allocation"));
          const portfolioSource = input.sources.find((s) => s.text.includes("ring buffers"));
          const parsed = req.schema.parse({
            contacts: [
              { field: "name", value: "Jordan Lee", sourceId: "resume", quote: "Jordan Lee" },
              {
                field: "email",
                value: "jordan@example.com",
                sourceId: "resume",
                quote: "San Francisco, CA | jordan@example.com | +1 415 555 0199",
              },
              {
                field: "phone",
                value: "+1 415 555 0199",
                sourceId: "resume",
                quote: "San Francisco, CA | jordan@example.com | +1 415 555 0199",
              },
              {
                field: "location",
                value: "San Francisco, CA",
                sourceId: "resume",
                quote: "San Francisco, CA | jordan@example.com | +1 415 555 0199",
              },
            ],
            facts: [
              {
                sourceId: readmeSource?.id ?? "missing",
                quote:
                  "Designed and shipped a zero-allocation span collector handling 120K spans/sec.",
                strength: "contribution",
              },
              {
                sourceId: portfolioSource?.id ?? "missing",
                quote:
                  "Cut trace ingestion memory by 58% by replacing JSON buffers with ring buffers.",
                strength: "contribution",
              },
            ],
          });
          return {
            data: parsed,
            provider: req.provider,
            model: req.model ?? "claude-sonnet-4-6",
            durationMs: 300,
            retries: 0,
            rawOutput: JSON.stringify(parsed),
          };
        },
      };

      const run = await runOnboardingProfileResearch({
        db: handle.db,
        eventBus,
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerWhichImpl: () => null,
        readPage: async (url) => {
          const page = pages[url];
          if (!page) {
            throw new Error("404");
          }
          return page;
        },
        structuredRunner,
      });

      expect(run.status).toBe("succeeded");
      expect(
        run.sources.some((s) => s.label === "GitHub · @jordanlee" && s.status === "done"),
      ).toBe(true);
      expect(run.sources.some((s) => s.label === "GitHub · tracer" && s.status === "done")).toBe(
        true,
      );
      expect(run.sources.some((s) => s.kind === "linkedin" && s.status === "unavailable")).toBe(
        true,
      );
      expect(run.sources.some((s) => s.url === "https://jordanlee.dev/projects/tracer")).toBe(true);

      expect(run.contactSuggestions).toMatchObject({
        fullName: "Jordan Lee",
        email: "jordan@example.com",
        phone: "+1 415 555 0199",
        location: "San Francisco, CA",
        github: "https://github.com/jordanlee",
        linkedin: "https://linkedin.com/in/jordanlee",
        website: "https://jordanlee.dev/",
      });
      expect(run.factsCount).toBe(2);
      expect(run.warning).toContain("LinkedIn");

      const portfolioDocs = listKnowledgeDocs(handle.db, "portfolio_snapshot");
      expect(portfolioDocs.length).toBeGreaterThanOrEqual(2);
      const searchHits = searchKnowledgeDocs(handle.sqlite, "zero-allocation");
      expect(searchHits.length).toBeGreaterThanOrEqual(1);
      expect(events.some((e) => e.type === "onboarding.agent_updated")).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("discovers bare portfolio domains in resume text, crawls blog posts, ignores email/tech domains, and validates protocol-stripped website quotes", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      const rawText = [
        "Gulkaran Singh",
        "647-512-8096 | gulkaransingh.m@gmail.com | linkedin.com/in/gulkaran | github.com/gulkaran | gulkaran.ca",
        "Skills: TypeScript, Node.js, Next.js, Socket.io, ASP.NET, Rust",
      ].join("\n");

      saveOnboardingResumeSource(handle.db, {
        title: "Gulkaran_Singh_Resume.pdf",
        rawText,
        links: [],
      });

      const fetchedUrls: string[] = [];
      const pages: Record<string, ResearchPage> = {
        "https://api.github.com/users/gulkaran": {
          url: "https://api.github.com/users/gulkaran",
          text: JSON.stringify({
            login: "gulkaran",
            type: "User",
            name: "Gulkaran Singh",
            blog: "https://gulkaran.ca/",
            html_url: "https://github.com/gulkaran",
          }),
          links: [],
        },
        "https://github.com/gulkaran": {
          url: "https://github.com/gulkaran",
          text: "Gulkaran Singh GitHub",
          links: [],
        },
        "https://api.github.com/users/gulkaran/repos?sort=updated&per_page=100&page=1": {
          url: "https://api.github.com/users/gulkaran/repos?sort=updated&per_page=100&page=1",
          text: "[]",
          links: [],
        },
        "https://linkedin.com/in/gulkaran": {
          url: "https://linkedin.com/in/gulkaran",
          text: "Sign in to view profile - authwall",
          links: [],
        },
        "https://gulkaran.ca/": {
          url: "https://gulkaran.ca/",
          title: "Gulkaran Singh",
          text: "Software engineer portfolio and technical writing.",
          links: ["https://gulkaran.ca/blog/fluid-sim"],
          linkHints: {
            "https://gulkaran.ca/blog/fluid-sim": {
              label: "How I built a GPU fluid simulator",
              heading: "Blog",
            },
          },
        },
        "https://gulkaran.ca/blog/fluid-sim": {
          url: "https://gulkaran.ca/blog/fluid-sim",
          title: "How I built a GPU fluid simulator",
          text: "Implemented a 60fps SPH fluid solver in Rust and WebGPU.",
          links: [],
        },
      };

      const structuredRunner: StructuredProviderRunner = {
        async runStructured(req) {
          const input = JSON.parse(req.userPrompt) as {
            sources: Array<{ id: string; text: string }>;
          };
          const blogSource = input.sources.find((s) => s.text.includes("SPH fluid solver"));
          const parsed = req.schema.parse({
            contacts: [
              {
                field: "website",
                value: "https://gulkaran.ca/",
                sourceId: "resume",
                quote: "gulkaran.ca",
              },
            ],
            facts: [
              {
                sourceId: blogSource?.id ?? "missing",
                quote: "Implemented a 60fps SPH fluid solver in Rust and WebGPU.",
                strength: "contribution",
              },
            ],
          });
          return {
            data: parsed,
            provider: req.provider,
            model: req.model ?? "claude-sonnet-4-6",
            durationMs: 120,
            retries: 0,
            rawOutput: JSON.stringify(parsed),
          };
        },
      };

      const run = await runOnboardingProfileResearch({
        db: handle.db,
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerWhichImpl: () => null,
        readPage: async (url) => {
          fetchedUrls.push(url);
          const page = pages[url];
          if (!page) {
            throw new Error("404");
          }
          return page;
        },
        structuredRunner,
      });

      expect(run.status).toBe("succeeded");
      expect(run.sources.some((s) => s.url === "https://gulkaran.ca/" && s.status === "done")).toBe(
        true,
      );
      expect(
        run.sources.some(
          (s) => s.url === "https://gulkaran.ca/blog/fluid-sim" && s.status === "done",
        ),
      ).toBe(true);
      expect(run.contactSuggestions?.website).toBe("https://gulkaran.ca/");
      expect(run.factsCount).toBe(1);
      // Should never try to fetch email or tech-stack false positives.
      expect(fetchedUrls.some((u) => u.includes("gmail.com"))).toBe(false);
      expect(fetchedUrls.some((u) => u.includes("socket.io"))).toBe(false);
      expect(fetchedUrls.some((u) => u.includes("asp.net"))).toBe(false);
      expect(fetchedUrls.some((u) => u.includes("node.js"))).toBe(false);
      // Should deduplicate gulkaran.ca across resume bare domain and GitHub blog field.
      expect(fetchedUrls.filter((u) => u === "https://gulkaran.ca/")).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("discovers and crawls portfolio from GitHub profile blog field when absent from resume", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      saveOnboardingResumeSource(handle.db, {
        title: "Minimal_Resume.txt",
        rawText: "Alex Kim\nalex@example.com | github.com/alexkim",
        links: [],
      });

      const pages: Record<string, ResearchPage> = {
        "https://api.github.com/users/alexkim": {
          url: "https://api.github.com/users/alexkim",
          text: JSON.stringify({
            login: "alexkim",
            type: "User",
            name: "Alex Kim",
            blog: "alexkim.dev",
            html_url: "https://github.com/alexkim",
          }),
          links: [],
        },
        "https://github.com/alexkim": {
          url: "https://github.com/alexkim",
          text: "Alex Kim GitHub",
          links: [],
        },
        "https://api.github.com/users/alexkim/repos?sort=updated&per_page=100&page=1": {
          url: "https://api.github.com/users/alexkim/repos?sort=updated&per_page=100&page=1",
          text: "[]",
          links: [],
        },
        "https://alexkim.dev/": {
          url: "https://alexkim.dev/",
          title: "Alex Kim — Site",
          text: "Personal portfolio of Alex Kim.",
          links: ["https://alexkim.dev/posts/compiler"],
          linkHints: {
            "https://alexkim.dev/posts/compiler": {
              label: "Writing a bytecode compiler",
              heading: "Posts",
            },
          },
        },
        "https://alexkim.dev/posts/compiler": {
          url: "https://alexkim.dev/posts/compiler",
          title: "Writing a bytecode compiler",
          text: "Built a register-based VM with 3x faster dispatch.",
          links: [],
        },
      };

      const structuredRunner: StructuredProviderRunner = {
        async runStructured(req) {
          const input = JSON.parse(req.userPrompt) as {
            sources: Array<{ id: string; text: string }>;
          };
          const postSource = input.sources.find((s) => s.text.includes("register-based VM"));
          const parsed = req.schema.parse({
            contacts: [],
            facts: [
              {
                sourceId: postSource?.id ?? "missing",
                quote: "Built a register-based VM with 3x faster dispatch.",
                strength: "contribution",
              },
            ],
          });
          return {
            data: parsed,
            provider: req.provider,
            model: req.model ?? "claude-sonnet-4-6",
            durationMs: 100,
            retries: 0,
            rawOutput: JSON.stringify(parsed),
          };
        },
      };

      const run = await runOnboardingProfileResearch({
        db: handle.db,
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerWhichImpl: () => null,
        readPage: async (url) => {
          const page = pages[url];
          if (!page) {
            throw new Error("404");
          }
          return page;
        },
        structuredRunner,
      });

      expect(run.status).toBe("succeeded");
      expect(run.sources.some((s) => s.url === "https://alexkim.dev/" && s.status === "done")).toBe(
        true,
      );
      expect(
        run.sources.some(
          (s) => s.url === "https://alexkim.dev/posts/compiler" && s.status === "done",
        ),
      ).toBe(true);
      expect(run.contactSuggestions?.website).toBe("https://alexkim.dev/");
      expect(run.factsCount).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("starts both onboarding agents over HTTP POST /api/onboarding/agents/start and exposes converted PDF", async () => {
    const dataDir = createTempDir();
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      const mockPdf = buildTestPdf([[{ text: "Sam Chen - Software Engineer", x: 72, y: 720 }]]);

      const config: ServerConfig = {
        host: "127.0.0.1",
        port: 3000,
        dataDir,
        dbPath: ":memory:",
        checkpointsDir: path.join(dataDir, "checkpoints"),
        auth: { mode: "local" },
        webDistDir: "/tmp/nonexistent",
        extensionId: null,
        submitUrlRewrites: [],
      };

      const app = createApp({
        db: handle.db,
        sqlite: handle.sqlite,
        config,
        eventBus,
        tectonicBin: "/usr/bin/true",
        providerWhichImpl: () => null,
        agenticRunner: {
          async runAgentic(req) {
            await writeFile(
              path.join(req.runDir, "resume.json"),
              JSON.stringify({
                header: { name: "Sam Chen", phone: "555-010-2000", email: "sam@example.com" },
                experience: [],
                projects: [],
                education: [],
                skills: [],
              }),
              "utf8",
            );
            await writeFile(path.join(req.runDir, "resume.pdf"), mockPdf);
            return {
              provider: req.provider,
              model: "claude-sonnet-4-6",
              finalText: "Done",
              toolTrace: [],
              rawStdout: "",
              rawStderr: "",
              durationMs: 100,
              exitCode: 0,
            };
          },
        },
        structuredRunner: {
          async runStructured(req) {
            return {
              data: req.schema.parse({
                contacts: [
                  { field: "name", value: "Sam Chen", sourceId: "resume", quote: "Sam Chen" },
                ],
                facts: [],
              }),
              provider: req.provider,
              model: "claude-sonnet-4-6",
              durationMs: 50,
              retries: 0,
              rawOutput: "{}",
            };
          },
        },
        validateFinalTex: async () => ({
          metrics: {
            ok: true,
            pageCount: 1,
            fillPct: 96.2,
            remainingHeightPt: 22,
            remainingLines: 1,
            overflowLines: 0,
            overfullBoxes: [],
            marginIssues: [],
            overlappingText: false,
            errors: [],
            hint: "PASS",
          },
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 50,
            pageCount: 1,
            fillPct: 96.2,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        }),
        readResearchPage: async () => {
          throw new Error("no network in test");
        },
      });

      // Without a resume, starting agents returns 400.
      const beforeUploadRes = await app.request("/api/onboarding/agents/start", {
        method: "POST",
      });
      expect(beforeUploadRes.status).toBe(400);

      // Upload a resume first.
      const uploadRes = await app.request("/api/onboarding/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Sam_Chen_Resume.txt",
          content: "Sam Chen\nsam@example.com\nBuilt TypeScript services.",
        }),
      });
      expect(uploadRes.status).toBe(200);

      // Kick off both onboarding agents.
      const startRes = await app.request("/api/onboarding/agents/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "claude", model: "claude-sonnet-4-6" }),
      });
      expect(startRes.status).toBe(202);
      const initial = OnboardingAgentsResponseSchema.parse(await startRes.json());
      expect(initial.conversion).not.toBeNull();
      expect(initial.research).not.toBeNull();

      // Poll briefly until both background promises settle.
      let settled = initial;
      for (let i = 0; i < 40; i += 1) {
        const pollRes = await app.request("/api/onboarding/agents");
        settled = OnboardingAgentsResponseSchema.parse(await pollRes.json());
        if (
          settled.conversion?.status === "succeeded" &&
          settled.research?.status === "succeeded"
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(settled.conversion?.status).toBe("succeeded");
      expect(settled.research?.status).toBe("succeeded");
      expect(settled.research?.contactSuggestions?.fullName).toBe("Sam Chen");

      // Converted PDF endpoint returns valid PDF bytes.
      const pdfRes = await app.request("/api/onboarding/resume.pdf");
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");

      // GET /api/onboarding reflects both completed agent runs.
      const stateRes = await app.request("/api/onboarding");
      const state = OnboardingStateResponseSchema.parse(await stateRes.json());
      expect(state.agents.conversion?.status).toBe("succeeded");
      expect(state.agents.research?.status).toBe("succeeded");

      const deleteRes = await app.request("/api/onboarding/resume", { method: "DELETE" });
      expect(deleteRes.status).toBe(200);
      const agentsRes = await app.request("/api/onboarding/agents");
      expect(await agentsRes.json()).toEqual({ conversion: null, research: null });
    } finally {
      handle.close();
    }
  });

  it.each([
    { provider: "agy", model: "gemini-4-neon", cliModel: "gemini-4-neon-high" },
    { provider: "claude", model: "claude-opus-5-5", cliModel: "claude-opus-5-5" },
  ])("runs both agents on $provider at the requested thinking level", async (target) => {
    const dataDir = createTempDir();
    const handle = openTestDatabase();
    const requests: Record<string, { model?: string; thinkingLevel?: string }> = {};
    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      saveOnboardingResumeSource(handle.db, { title: "Resume.txt", rawText: "Taylor Kim" });
      const app = createApp({
        db: handle.db,
        sqlite: handle.sqlite,
        config: {
          host: "127.0.0.1",
          port: 3000,
          dataDir,
          dbPath: ":memory:",
          checkpointsDir: path.join(dataDir, "checkpoints"),
          auth: { mode: "local" },
          webDistDir: "/tmp/nonexistent",
          extensionId: null,
          submitUrlRewrites: [],
        },
        eventBus: new EventBus(),
        tectonicBin: "/usr/bin/true",
        providerWhichImpl: () => null,
        agenticRunner: {
          async runAgentic(req) {
            requests.conversion = { model: req.model, thinkingLevel: req.thinkingLevel };
            throw new Error("stop after the request is captured");
          },
        },
        structuredRunner: {
          async runStructured(req) {
            requests.research = { model: req.model, thinkingLevel: req.thinkingLevel };
            throw new Error("stop after the request is captured");
          },
        },
      });
      const start = (thinkingLevel: string) =>
        app.request("/api/onboarding/agents/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: target.provider, model: target.model, thinkingLevel }),
        });

      expect((await start("maximum")).status).toBe(400);
      expect((await start("high")).status).toBe(202);
      await vi.waitFor(() => expect(Object.keys(requests)).toHaveLength(2));

      const expected = { model: target.cliModel, thinkingLevel: "high" };
      expect(requests).toEqual({ conversion: expected, research: expected });
      await vi.waitFor(async () => {
        const res = await app.request("/api/onboarding/agents");
        const state = OnboardingAgentsResponseSchema.parse(await res.json());
        expect([state.conversion?.status, state.research?.status]).toEqual(["failed", "failed"]);
      });
    } finally {
      handle.close();
    }
  });

  it("fails a run the last server process left active so it can be started again", async () => {
    const dataDir = createTempDir();
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      saveOnboardingResumeSource(handle.db, { title: "Resume.txt", rawText: "Taylor Kim" });
      let calls = 0;
      const deps = {
        db: handle.db,
        dataDir,
        providerWhichImpl: () => null,
        structuredRunner: {
          runStructured() {
            calls += 1;
            return new Promise<never>(() => {});
          },
        },
      };
      createOnboardingAgentsManager(deps).start({ kinds: ["resume_research"], provider: "claude" });
      await vi.waitFor(() => expect(calls).toBe(1));

      const restarted = createOnboardingAgentsManager(deps);
      expect(restarted.getState().research).toMatchObject({
        status: "failed",
        error: expect.stringContaining("restarted"),
      });
      restarted.start({ kinds: ["resume_research"], provider: "claude" });
      await vi.waitFor(() => expect(calls).toBe(2));
    } finally {
      handle.close();
    }
  });

  it("deduplicates concurrent manager starts for the same resume hash", async () => {
    const dataDir = createTempDir();
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      saveOnboardingResumeSource(handle.db, {
        title: "Resume.txt",
        rawText: "Taylor Kim\ntaylor@example.com",
      });
      let calls = 0;
      const manager = createOnboardingAgentsManager({
        db: handle.db,
        dataDir,
        structuredRunner: {
          async runStructured(req) {
            calls += 1;
            await new Promise((resolve) => setTimeout(resolve, 40));
            return {
              data: req.schema.parse({ contacts: [], facts: [] }),
              provider: req.provider,
              model: "claude-sonnet-4-6",
              durationMs: 40,
              retries: 0,
              rawOutput: "{}",
            };
          },
        },
        providerWhichImpl: () => null,
      });

      manager.start({ kinds: ["resume_research"], provider: "claude" });
      manager.start({ kinds: ["resume_research"], provider: "claude" });
      await manager.waitForIdle();
      expect(calls).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("uses saved custom system prompts for onboarding conversion and profile research", async () => {
    const handle = openTestDatabase();
    const dataDir = createTempDir();
    const eventBus = new EventBus();

    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      saveOnboardingResumeSource(handle.db, {
        title: "jordan.pdf",
        rawText: "Jordan Lee\njordan@example.com\nBuilt TypeScript pipelines at Acme.",
        links: [],
      });

      const customConversionPrompt = "# Custom Conversion Prompt\nConvert strictly.";
      const customResearchPrompt = "# Custom Research Prompt\nExtract only verified facts.";
      upsertStagePrompt(handle.db, "onboarding_conversion", customConversionPrompt);
      upsertStagePrompt(handle.db, "onboarding_research", customResearchPrompt);

      const mockPdf = buildTestPdf([[{ text: "Jordan Lee", x: 72, y: 720 }]]);

      let seenConversionPrompt = "";
      const agenticRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          seenConversionPrompt = req.systemPrompt;
          await writeFile(
            path.join(req.runDir, "resume.json"),
            JSON.stringify({
              header: { name: "Jordan Lee", phone: "555-010-2000", email: "jordan@example.com" },
              experience: [],
              projects: [],
              education: [],
              skills: [],
            }),
            "utf8",
          );
          await writeFile(path.join(req.runDir, "resume.pdf"), mockPdf);
          return {
            provider: req.provider,
            model: req.model ?? "claude-sonnet-4-6",
            finalText: "Converted.",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 100,
            exitCode: 0,
          };
        },
      };

      await runOnboardingResumeConversion({
        db: handle.db,
        dataDir,
        eventBus,
        provider: "claude",
        model: "claude-sonnet-4-6",
        agenticRunner,
        providerWhichImpl: () => null,
        tectonicBin: "/usr/bin/true",
        validateFinalTex: async () => ({
          metrics: {
            ok: true,
            pageCount: 1,
            fillPct: 97,
            remainingHeightPt: 18,
            remainingLines: 1,
            overflowLines: 0,
            overfullBoxes: [],
            marginIssues: [],
            overlappingText: false,
            errors: [],
            hint: "PASS",
          },
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 50,
            pageCount: 1,
            fillPct: 97,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        }),
      });
      expect(seenConversionPrompt).toBe(customConversionPrompt);

      let seenResearchPrompt = "";
      const structuredRunner: StructuredProviderRunner = {
        async runStructured(req) {
          seenResearchPrompt = req.systemPrompt;
          return {
            provider: req.provider,
            model: req.model ?? "gpt-5",
            data: req.schema.parse({
              contactSuggestions: {},
              findings: [],
            }),
            rawOutput: "{}",
            durationMs: 10,
            retries: 0,
          };
        },
      };

      await runOnboardingProfileResearch({
        db: handle.db,
        eventBus,
        provider: "codex",
        model: "gpt-5",
        providerWhichImpl: () => null,
        structuredRunner,
      });
      expect(seenResearchPrompt).toBe(customResearchPrompt);
    } finally {
      handle.close();
    }
  });

  it("replaces base resume via POST /api/settings/base-resume, rejects non-PDF and concurrent uploads, and saves a .pdf title", async () => {
    const dataDir = createTempDir();
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };
    const conversionStarted = deferred();
    const finishGate = deferred();

    const convertedPdf = buildTestPdf([[{ text: "Alex Rivera 2026", x: 72, y: 720 }]]);
    const uploadedPdf = buildTestPdf([[{ text: "Alex Rivera Updated Resume", x: 72, y: 720 }]]);

    try {
      seedTestScenario(handle.db, handle.sqlite, "manual-review");
      const app = createApp({
        db: handle.db,
        sqlite: handle.sqlite,
        config: {
          host: "127.0.0.1",
          port: 3000,
          dataDir,
          dbPath: ":memory:",
          checkpointsDir: path.join(dataDir, "checkpoints"),
          auth: { mode: "local" },
          webDistDir: "/tmp/nonexistent",
          extensionId: null,
          submitUrlRewrites: [],
        },
        eventBus,
        tectonicBin: "/usr/bin/true",
        providerWhichImpl: () => null,
        agenticRunner: {
          async runAgentic(req) {
            conversionStarted.resolve();
            await finishGate.promise;
            await writeFile(
              path.join(req.runDir, "resume.json"),
              JSON.stringify({
                header: { name: "Alex Rivera", phone: "555-010-2000", email: "alex@example.com" },
                experience: [],
                projects: [],
                education: [],
                skills: [],
              }),
              "utf8",
            );
            await writeFile(path.join(req.runDir, "resume.pdf"), convertedPdf);
            return {
              provider: req.provider,
              model: req.model ?? "claude-sonnet-4-6",
              finalText: "Converted.",
              toolTrace: [],
              rawStdout: "",
              rawStderr: "",
              durationMs: 120,
              exitCode: 0,
            };
          },
        },
        validateFinalTex: async () => ({
          metrics: {
            ok: true,
            pageCount: 1,
            fillPct: 96.5,
            remainingHeightPt: 18,
            remainingLines: 1,
            overflowLines: 0,
            overfullBoxes: [],
            marginIssues: [],
            overlappingText: false,
            errors: [],
            hint: "PASS",
          },
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 40,
            pageCount: 1,
            fillPct: 96.5,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        }),
      });

      const nonPdfForm = new FormData();
      nonPdfForm.append(
        "file",
        new File(["plain text resume"], "Alex_Rivera_Resume.txt", { type: "text/plain" }),
      );
      const nonPdfRes = await app.request("/api/settings/base-resume", {
        method: "POST",
        body: nonPdfForm,
      });
      expect(nonPdfRes.status).toBe(400);

      const uploadForm = new FormData();
      uploadForm.append(
        "file",
        new File([new Uint8Array(uploadedPdf)], "Alex_Rivera_2026.pdf", {
          type: "application/pdf",
        }),
      );
      const uploadRes = await app.request("/api/settings/base-resume", {
        method: "POST",
        body: uploadForm,
      });
      expect(uploadRes.status).toBe(202);
      const uploadBody = ReplaceBaseResumeResponseSchema.parse(await uploadRes.json());
      expect(uploadBody.doc.title).toBe("Alex_Rivera_2026.pdf");
      expect(uploadBody.conversion.kind).toBe("resume_conversion");

      await conversionStarted.promise;

      const duringSettings = SettingsResponseSchema.parse(
        await (await app.request("/api/settings")).json(),
      );
      expect(duringSettings.baseResume?.title).toBe("Alex_Rivera_2026.pdf");
      expect(duringSettings.baseResumePdfAvailable).toBe(false);
      expect(duringSettings.resumeConversion?.status).toBe("running");

      const conflictForm = new FormData();
      conflictForm.append(
        "file",
        new File([new Uint8Array(uploadedPdf)], "Another_Resume.pdf", {
          type: "application/pdf",
        }),
      );
      const conflictRes = await app.request("/api/settings/base-resume", {
        method: "POST",
        body: conflictForm,
      });
      expect(conflictRes.status).toBe(409);

      finishGate.resolve();

      let finalSettings = duringSettings;
      for (let i = 0; i < 40; i += 1) {
        finalSettings = SettingsResponseSchema.parse(
          await (await app.request("/api/settings")).json(),
        );
        if (finalSettings.resumeConversion?.status === "succeeded") {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(finalSettings.resumeConversion?.status).toBe("succeeded");
      expect(finalSettings.baseResume?.title).toBe("Alex_Rivera_2026.pdf");
      expect(finalSettings.baseResumePdfAvailable).toBe(true);
      expect(getBaseResumeDoc(handle.db)?.title).toBe("Alex_Rivera_2026.pdf");
      expect(events.some((e) => e.type === "onboarding.agent_updated")).toBe(true);

      const pdfRes = await app.request("/api/onboarding/resume.pdf");
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    } finally {
      finishGate.resolve();
      handle.close();
    }
  });
});
