// @vitest-environment jsdom
import { parseEvaluationsSearch } from "@/components/evals/eval-meta";
import { queryKeys } from "@/lib/api";
import type {
  EvalComparisonDetail,
  EvalComparisonEntry,
  EvalDashboardResponse,
  EvalRunDetailResponse,
  EvalRunSummary,
} from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EvaluationsPage } from "./EvaluationsPage";

const T0 = "2026-12-18T10:00:00.000Z";
const T1 = "2026-12-18T10:04:00.000Z";

const run: EvalRunSummary = {
  id: "run-5",
  runCode: "EVR-0005",
  datasetId: "ds-1",
  datasetCode: "DS-001",
  datasetName: "Resume tailoring suite",
  datasetVersion: 1,
  stage: "tailor_resume",
  status: "succeeded",
  provider: "claude",
  model: "claude-sonnet-5-5",
  thinkingLevel: "high",
  promptHash: "abc123",
  promptLabel: "Stage prompt",
  overallScore: 85.8,
  grade: "B",
  taskSuccess: 83.6,
  compliance: 97.2,
  efficiency: 91,
  passedCount: 4,
  totalCases: 5,
  violationsCount: 1,
  regressionsCount: 1,
  durationMs: 240_000,
  inputTokens: 12_000,
  cachedInputTokens: 4_000,
  outputTokens: 3_000,
  costUsd: 1.32,
  startedAt: T0,
  finishedAt: T1,
  error: null,
};

const dashboard: EvalDashboardResponse = {
  workspace: {
    overallScore: 85.8,
    grade: "B+",
    datasetCount: 2,
    runCount: 5,
    taskSuccess: 83.6,
    compliance: 97.2,
    efficiency: 97,
    regressionsCount: 2,
  },
  stageCards: [
    {
      stage: "tailor_resume",
      code: "STG-001",
      label: "Tailor Resume",
      activeRoute: { provider: "claude", model: "claude-sonnet-5-5", thinkingLevel: "high" },
      overallScore: 85.8,
      grade: "B+",
      taskSuccess: 83.3,
      compliance: 91.7,
      efficiency: 98.3,
      runCount: 2,
      trend: [84.1, 85.8],
      regressionsCount: 1,
      latestDatasetId: "ds-1",
      latestDatasetName: "Resume tailoring suite",
      implicitAcceptRate: 88,
      arenaWinRate: 60,
    },
    {
      stage: "draft_answers",
      code: "STG-002",
      label: "Draft Answers",
      activeRoute: { provider: "codex", model: "gpt-5.5", thinkingLevel: "medium" },
      overallScore: 88.1,
      grade: "B+",
      taskSuccess: 87.5,
      compliance: 100,
      efficiency: 98.8,
      runCount: 1,
      trend: [88.1],
      regressionsCount: 0,
      latestDatasetId: "ds-2",
      latestDatasetName: "Answer drafting suite",
      implicitAcceptRate: null,
      arenaWinRate: null,
    },
  ],
  untestedStages: [
    { stage: "extract_keywords", label: "Extract Keywords", canCreateDataset: true },
    { stage: "assistant", label: "Raven Assistant", canCreateDataset: false },
  ],
  datasets: [
    {
      id: "ds-1",
      code: "DS-001",
      name: "Resume tailoring suite",
      stage: "tailor_resume",
      version: 1,
      description: "",
      caseCount: 5,
      latestRunId: "run-5",
      latestRunAt: T1,
      passRate: 80,
      passedCount: 4,
      latestCaseDots: [1, 2, 3, 4, 5].map((n) => ({
        caseId: `case-${n}`,
        label: `Case ${n}`,
        passed: n !== 3,
        regressed: n === 3,
        score: n === 3 ? 52 : 90,
      })),
      createdAt: T0,
      updatedAt: T1,
    },
  ],
  recentRuns: [run],
  recentComparisons: [],
  leaderboard: [
    {
      stage: "tailor_resume",
      provider: "claude",
      model: "claude-sonnet-5-5",
      thinkingLevel: "high",
      isDefaultRoute: true,
      evalRuns: 2,
      avgScore: 85.8,
      grade: "B",
      arenaWins: 3,
      arenaMatches: 5,
      arenaWinRate: 60,
      productionSamples: 12,
      acceptAsIsRate: 88,
      avgFollowUpEdits: 0.4,
      avgCostUsd: 0.26,
      avgDurationMs: 48_000,
    },
    {
      stage: "tailor_resume",
      provider: "codex",
      model: "gpt-5.5",
      thinkingLevel: "medium",
      isDefaultRoute: false,
      evalRuns: 1,
      avgScore: 90.2,
      grade: "A-",
      arenaWins: 2,
      arenaMatches: 5,
      arenaWinRate: 40,
      productionSamples: 0,
      acceptAsIsRate: null,
      avgFollowUpEdits: null,
      avgCostUsd: 0.31,
      avgDurationMs: 52_000,
    },
  ],
  targetOptions: [
    {
      kind: "application",
      id: "app-1",
      label: "Acme · Engineer",
      company: "Acme",
      roleTitle: "Engineer",
      hasFormFields: true,
      openEndedCount: 2,
    },
    {
      kind: "fixture",
      id: "case-1",
      label: "Starter · Platform engineer",
      company: "Starter Co",
      roleTitle: "Platform engineer",
      hasFormFields: false,
      openEndedCount: 0,
    },
  ],
};

const runDetail: EvalRunDetailResponse = {
  run,
  cases: [
    {
      id: "rc-3",
      runId: "run-5",
      caseId: "case-3",
      caseLabel: "Case 3",
      status: "succeeded",
      passed: false,
      regressed: true,
      score: {
        overallScore: 52,
        passed: false,
        taskSuccess: 40,
        compliance: 60,
        efficiency: 70,
        violations: 1,
        checks: [
          {
            id: "one-page",
            label: "Fits one page",
            category: "compliance",
            passed: false,
            score: 0,
            detail: "Overflowed by 3 lines",
          },
        ],
        summaryMetrics: {},
      },
      resumeScore: {
        before: 62,
        after: 74,
        beforeBreakdown: { skills: 18, relevance: 14, title: 15, freshness: 15 },
        afterBreakdown: { skills: 26, relevance: 18, title: 15, freshness: 15 },
      },
      output: null,
      inputTokens: 2_500,
      cachedInputTokens: 1_000,
      outputTokens: 600,
      costUsd: 0.27,
      durationMs: 48_000,
      error: null,
    },
  ],
};

function entry(label: string, model: string | null): EvalComparisonEntry {
  return {
    id: `entry-${label}`,
    comparisonId: "cmp-1",
    blindLabel: label,
    status: "succeeded",
    provider: model ? "codex" : null,
    model,
    thinkingLevel: model ? "medium" : null,
    promptLabel: model ? "Stage prompt" : null,
    score: {
      overallScore: label === "A" ? 92 : 78,
      passed: true,
      taskSuccess: 90,
      compliance: 95,
      efficiency: 90,
      violations: 0,
      checks: [],
      summaryMetrics: {},
    },
    resumeScore: null,
    output: {
      stage: "extract_keywords",
      rawCount: 3,
      spans: [
        {
          id: `${label}-ts`,
          text: "TypeScript",
          kind: "extracted",
          category: "technology",
          importance: "required",
          startOffset: 0,
          endOffset: 10,
        },
        {
          id: `${label}-pg`,
          text: "Postgres",
          kind: "extracted",
          category: "technology",
          importance: "preferred",
          startOffset: 12,
          endOffset: 20,
        },
      ],
    },
    hasPdf: false,
    inputTokens: 900,
    cachedInputTokens: 0,
    outputTokens: 200,
    costUsd: 0.02,
    durationMs: 6_000,
    error: null,
  };
}

const maskedComparison: EvalComparisonDetail = {
  id: "cmp-1",
  code: "CMP-0001",
  stage: "extract_keywords",
  status: "succeeded",
  targetLabel: "Acme · Engineer",
  applicationId: "app-1",
  datasetCaseId: null,
  blindMode: true,
  revealed: false,
  winnerEntryId: null,
  winnerLabel: null,
  winnerModel: null,
  appliedAt: null,
  contenderCount: 2,
  createdAt: T0,
  finishedAt: T1,
  notes: null,
  entries: [entry("A", null), entry("B", null)],
};

const votedComparison: EvalComparisonDetail = {
  ...maskedComparison,
  revealed: true,
  winnerEntryId: "entry-B",
  winnerLabel: "B",
  winnerModel: "gpt-5.5-mini",
  entries: [entry("A", "gpt-5.5"), entry("B", "gpt-5.5-mini")],
};

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let calls: Call[];
let responses: Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = [];
  responses = {
    "GET /api/evals/dashboard": dashboard,
    "GET /api/evals/runs/run-5": runDetail,
    "GET /api/evals/comparisons/cmp-1": { comparison: maskedComparison },
    "POST /api/evals/comparisons/cmp-1/vote": { comparison: votedComparison },
    "POST /api/evals/comparisons/cmp-1/reveal": {
      comparison: { ...maskedComparison, revealed: true },
    },
    "POST /api/evals/comparisons/cmp-1/apply": {
      comparison: { ...votedComparison, appliedAt: T1 },
      applicationId: "app-1",
      appliedStage: "extract_keywords",
    },
    "POST /api/evals/comparisons": { comparison: { ...maskedComparison, id: "cmp-2" } },
    "POST /api/evals/datasets": { dataset: { ...dashboard.datasets[0], id: "ds-9" } },
    "PUT /api/settings/model-routes/tailor_resume": {
      route: {
        stage: "tailor_resume",
        provider: "codex",
        model: "gpt-5.5",
        thinkingLevel: "medium",
        updatedAt: T1,
      },
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const payload = responses[`${method} ${url}`];
      return payload === undefined
        ? new Response("{}", { status: 404 })
        : new Response(JSON.stringify(payload), { status: 200 });
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.settings, {
    modelRoutes: [
      {
        stage: "draft_answers",
        provider: "claude",
        model: "claude-sonnet-5-5",
        thinkingLevel: "high",
      },
    ],
  });
  client.setQueryData(queryKeys.providers, {
    providers: [
      {
        provider: "claude",
        binary: "claude",
        installed: true,
        version: null,
        resolvedPath: null,
        authenticated: true,
        authDetail: null,
        loginCommand: "claude login",
        logoutSupported: false,
        enabled: true,
        models: [
          { id: "claude-sonnet-5-5", label: "Sonnet 5.5", favorite: false },
          { id: "claude-opus-5-5", label: "Opus 5.5", favorite: false },
        ],
      },
    ],
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function lastWrite() {
  return calls.filter((call) => call.method !== "GET").at(-1);
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(path = "/agents/evaluations") {
  const rootRoute = createRootRoute({ component: Outlet });
  const page = createRoute({
    getParentRoute: () => rootRoute,
    path: "/agents/evaluations",
    validateSearch: parseEvaluationsSearch,
    component: EvaluationsPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await act(async () => {
    await router.load();
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  );
  await flush();
  return router;
}

function section(label: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!element) throw new Error(`missing ${label}`);
  return element;
}

function button(name: string, scope: ParentNode = document): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (element) =>
      element.getAttribute("aria-label") === name || element.textContent?.trim() === name,
  );
  if (!match) throw new Error(`missing button ${name}`);
  return match;
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await flush();
}

it("grades the workspace and each tested stage", async () => {
  await render();
  const grade = section("Workspace grade");
  expect(grade.textContent).toContain("85.8");
  expect(grade.textContent).toContain("B+");
  expect(grade.textContent).toContain("Workspace grade across 2 datasets");
  expect(grade.textContent).toContain("Regressions vs previous run");
  expect(grade.textContent).toContain("Evaluation runs · 2 datasets");

  const tailor = section("Tailor Resume report card");
  expect(tailor.textContent).toContain("STG-001 · claude-sonnet-5-5");
  expect(tailor.textContent).toContain("2 runs");
  expect(tailor.textContent).toContain("1 regression");
  expect(tailor.textContent).toContain("Accept-as-is 88%");
  expect(tailor.querySelector('[aria-label="Score trend 84.1, 85.8"]')).not.toBeNull();

  const answers = section("Draft Answers report card");
  expect(answers.textContent).toContain("One run so far");
  expect(answers.textContent).toContain("No regressions");
  expect(answers.textContent).not.toContain("Accept-as-is");
});

it("offers tests for evaluable stages only and creates a starter dataset", async () => {
  await render();
  const tray = section("Not tested yet");
  expect(tray.textContent).toContain("2 stages have no evaluation dataset");
  expect(
    tray.querySelector('[aria-label="Raven Assistant can\'t be evaluated yet"]'),
  ).not.toBeNull();

  await click(button("Add tests for Extract Keywords"));
  const dialog = section("New dataset");
  expect(button("Extract Keywords", dialog).getAttribute("aria-pressed")).toBe("true");
  await click(button("Create dataset", dialog));

  expect(calls.find((call) => call.method === "POST")).toEqual({
    method: "POST",
    url: "/api/evals/datasets",
    body: { stage: "extract_keywords", source: "starter" },
  });
  expect(document.querySelector('[aria-label="New dataset"]')).toBeNull();
});

it("draws one dot per case from the latest run", async () => {
  await render();
  const card = section("Resume tailoring suite");
  expect(card.textContent).toContain("DS-001 · v1 · 5 cases");
  expect(card.textContent).toContain("80%");
  expect(card.textContent).toContain("4/5 passed");
  expect(card.querySelectorAll('[data-verdict="passed"]')).toHaveLength(4);
  expect(card.querySelector('[aria-label="Case 3 failed"]')).not.toBeNull();
});

it("lists runs and opens a run's per-case checks", async () => {
  await render();
  const table = section("Evaluation runs");
  const row = table.querySelector('[aria-label="Open EVR-0005"]');
  expect(row?.textContent).toContain("4/5");
  expect(row?.textContent).toContain("$1.32");
  expect(row?.textContent).toContain("4 min");

  await click(row as Element);
  const dialog = section("Run detail");
  expect(dialog.textContent).toContain("EVR-0005 · Resume tailoring suite");
  expect(dialog.textContent).toContain("4/5 passed · 1 violation · 1 regression");
  expect(dialog.textContent).toContain("Regressed");
  expect(dialog.textContent).toContain("(+12)");
  expect(dialog.textContent).toContain("Fits one page");
  expect(dialog.textContent).toContain("Overflowed by 3 lines");
  expect(dialog.textContent).toContain("2.50K in · 1.00K cached · 600 out · $0.27");
});

it("hides models until a vote, then reveals them and applies the winner", async () => {
  await render("/agents/evaluations?comparisonId=cmp-1");
  const arena = section("Blind Arena");
  expect(section("Candidate A").textContent).toContain("92.0");
  expect(arena.textContent).not.toContain("gpt-5.5");
  expect(section("required keywords").textContent).toContain("TypeScript");
  expect(section("preferred keywords").textContent).toContain("Postgres");
  expect(arena.textContent).not.toContain("Apply to application");

  await click(button("Pick as winner", section("Candidate B")));
  expect(lastWrite()).toEqual({
    method: "POST",
    url: "/api/evals/comparisons/cmp-1/vote",
    body: { winnerEntryId: "entry-B" },
  });
  const winner = section("Candidate B");
  expect(winner.querySelector('[aria-label="Winner"]')).not.toBeNull();
  expect(winner.textContent).toContain("gpt-5.5-mini");
  expect(section("Candidate A").textContent).toContain("gpt-5.5");
  expect(arena.textContent).not.toContain("Pick as winner");

  await click(button("Apply to application", winner));
  expect(lastWrite()).toMatchObject({
    method: "POST",
    url: "/api/evals/comparisons/cmp-1/apply",
  });
  expect(section("Candidate B").textContent).toContain("Applied");
});

it("reveals model names on request without a vote", async () => {
  await render("/agents/evaluations?comparisonId=cmp-1");
  await click(button("Reveal models"));
  expect(lastWrite()).toMatchObject({
    method: "POST",
    url: "/api/evals/comparisons/cmp-1/reveal",
  });
  expect(document.querySelector('[aria-label="Blind Arena"]')?.textContent).not.toContain(
    "Reveal models",
  );
});

it("launches a comparison on the linked application and opens its results", async () => {
  const router = await render("/agents/evaluations?compareAppId=app-1&stage=draft_answers");
  const setup = section("Comparison setup");
  expect(button("Draft Answers", setup).getAttribute("aria-pressed")).toBe("true");
  expect(setup.textContent).toContain("Acme · Engineer");

  await click(button("Run comparison", setup));
  expect(calls.find((call) => call.url === "/api/evals/comparisons")?.body).toEqual({
    stage: "draft_answers",
    blindMode: true,
    applicationId: "app-1",
    contenders: [
      { provider: "claude", model: "claude-sonnet-5-5", thinkingLevel: "high" },
      { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "medium" },
    ],
  });
  expect(router.state.location.search).toEqual({ comparisonId: "cmp-2" });
  expect(document.querySelector('[aria-label="Blind Arena"]')).not.toBeNull();
});

it("sets a leaderboard model as the stage's default route", async () => {
  await render();
  await click(button("Model leaderboard"));
  const board = section("Model leaderboard");
  const rows = Array.from(board.querySelectorAll("tbody tr"));
  expect(rows[0]?.textContent).toContain("gpt-5.5");
  expect(rows[1]?.textContent).toContain("Default");

  await click(button("Set gpt-5.5 as default for Tailor Resume", board));
  expect(lastWrite()).toEqual({
    method: "PUT",
    url: "/api/settings/model-routes/tailor_resume",
    body: { provider: "codex", model: "gpt-5.5", thinkingLevel: "medium" },
  });
});

it("shows the resume match score delta pill on tailor_resume Blind Arena contenders", async () => {
  const tailorComparison: EvalComparisonDetail = {
    ...maskedComparison,
    id: "cmp-tailor",
    code: "CMP-002",
    stage: "tailor_resume",
    targetLabel: "Uber · Software Engineer II - Backend",
    entries: [
      {
        ...entry("A", null),
        resumeScore: {
          before: 68,
          after: 84,
          beforeBreakdown: { skills: 20, relevance: 13, title: 20, freshness: 15 },
          afterBreakdown: { skills: 32, relevance: 17, title: 20, freshness: 15 },
        },
      },
      {
        ...entry("B", null),
        resumeScore: {
          before: 68,
          after: 66,
          beforeBreakdown: { skills: 20, relevance: 13, title: 20, freshness: 15 },
          afterBreakdown: { skills: 20, relevance: 11, title: 20, freshness: 15 },
        },
      },
    ],
  };
  responses["GET /api/evals/comparisons/cmp-tailor"] = { comparison: tailorComparison };

  await render("/agents/evaluations?comparisonId=cmp-tailor");
  const candidateA = section("Candidate A");
  expect(candidateA.textContent).toContain("68");
  expect(candidateA.textContent).toContain("84");
  expect(candidateA.textContent).toContain("(+16)");
  const pillA = candidateA.querySelector('[aria-label="Resume match score 68 to 84 (+16)"]');
  expect(pillA?.getAttribute("title")).toContain("Programmatic match: 68 -> 84");
  expect(pillA?.getAttribute("title")).toContain("Skills 20 -> 32");

  const candidateB = section("Candidate B");
  expect(candidateB.textContent).toContain("68");
  expect(candidateB.textContent).toContain("66");
  expect(candidateB.textContent).toContain("(-2)");
});

it("supports custom prompt overrides and experiment labels in Blind Arena setup", async () => {
  await render("/agents/evaluations?compareAppId=app-1&stage=draft_answers");
  const setup = section("Comparison setup");

  const promptButtons = Array.from(setup.querySelectorAll("button")).filter(
    (btn) => btn.textContent?.trim() === "Prompt",
  );
  const firstPromptBtn = promptButtons[0];
  expect(firstPromptBtn).toBeDefined();
  if (firstPromptBtn) await click(firstPromptBtn);

  const labelInput = setup.querySelector(
    'input[aria-label="Experiment label for candidate A"]',
  ) as HTMLInputElement | null;
  const promptTextarea = setup.querySelector(
    'textarea[aria-label="Prompt override for candidate A"]',
  ) as HTMLTextAreaElement | null;
  expect(labelInput).not.toBeNull();
  expect(promptTextarea).not.toBeNull();
  if (labelInput && promptTextarea) {
    await act(async () => {
      const setNativeValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
        const proto = Object.getPrototypeOf(el);
        const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
        descriptor?.set?.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setNativeValue(labelInput, "Concise voice");
      setNativeValue(promptTextarea, "Keep every answer under 4 sentences.");
    });
  }

  await click(button("Run comparison", setup));
  expect(calls.find((call) => call.url === "/api/evals/comparisons")?.body).toEqual({
    stage: "draft_answers",
    blindMode: true,
    applicationId: "app-1",
    contenders: [
      {
        provider: "claude",
        model: "claude-sonnet-5-5",
        thinkingLevel: "high",
        promptLabel: "Concise voice",
        promptOverride: "Keep every answer under 4 sentences.",
      },
      {
        provider: "claude",
        model: "claude-opus-5-5",
        thinkingLevel: "medium",
      },
    ],
  });
});

it("hides automated scores while blind on draft_answers, puts AI-drafted answers first, and reveals label after voting", async () => {
  const draftOutput = (whyText: string) => ({
    stage: "draft_answers" as const,
    draftedKeys: ["why_tailscale"],
    fields: [
      {
        applicationId: "app-1",
        field: {
          key: "first_name",
          label: "First Name",
          kind: "text" as const,
          required: true,
          source: "api" as const,
          options: null,
        },
        answer: {
          status: "ready" as const,
          origin: "profile" as const,
          value: { kind: "text" as const, text: "Alex" },
        },
        submittedValue: null,
        updatedAt: T1,
      },
      {
        applicationId: "app-1",
        field: {
          key: "why_tailscale",
          label: "Why are you interested in joining Tailscale?",
          kind: "textarea" as const,
          required: true,
          source: "api" as const,
          options: null,
        },
        answer: {
          status: "ready" as const,
          origin: "ai" as const,
          value: { kind: "text" as const, text: whyText },
        },
        submittedValue: null,
        updatedAt: T1,
      },
    ],
  });

  const entryA: EvalComparisonEntry = {
    ...entry("A", null),
    comparisonId: "cmp-draft-blind",
    output: draftOutput("Natural humanized answer for A."),
  };
  const entryB: EvalComparisonEntry = {
    ...entry("B", null),
    comparisonId: "cmp-draft-blind",
    output: draftOutput("Baseline answer for B."),
  };

  const blindDraftComp: EvalComparisonDetail = {
    ...maskedComparison,
    id: "cmp-draft-blind",
    code: "CMP-003",
    stage: "draft_answers",
    targetLabel: "Tailscale · Software Engineer, Backend",
    entries: [entryA, entryB],
  };

  const revealedDraftComp: EvalComparisonDetail = {
    ...blindDraftComp,
    revealed: true,
    winnerEntryId: "entry-A",
    winnerLabel: "A",
    winnerModel: "gemini-4-neon",
    entries: [
      {
        ...entryA,
        provider: "agy",
        model: "gemini-4-neon",
        thinkingLevel: "medium",
        promptLabel: "Concise voice",
      },
      {
        ...entryB,
        provider: "agy",
        model: "gemini-4-hydrogen",
        thinkingLevel: "low",
        promptLabel: "Default",
      },
    ],
  };

  responses["GET /api/evals/comparisons/cmp-draft-blind"] = { comparison: blindDraftComp };
  responses["POST /api/evals/comparisons/cmp-draft-blind/vote"] = {
    comparison: revealedDraftComp,
  };

  await render("/agents/evaluations?comparisonId=cmp-draft-blind");
  const candidateA = section("Candidate A");
  // Automated score is hidden while blind on draft_answers
  expect(candidateA.textContent).not.toContain("92.0");
  expect(candidateA.textContent).toContain("Blind read");
  // AI-drafted answer is shown immediately; profile field is collapsed behind toggle
  expect(candidateA.textContent).toContain("Natural humanized answer for A.");
  expect(candidateA.textContent).not.toContain("First Name");
  await click(button("Show 1 profile field", candidateA));
  expect(candidateA.textContent).toContain("First Name");

  // Voting reveals score, model, and prompt label
  await click(button("Pick as winner", candidateA));
  const revealedA = section("Candidate A");
  expect(revealedA.textContent).toContain("92.0");
  expect(revealedA.textContent).toContain("Concise voice");
  expect(revealedA.textContent).toContain("gemini-4-neon");
});
