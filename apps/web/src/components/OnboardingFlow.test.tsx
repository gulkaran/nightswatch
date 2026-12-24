// @vitest-environment jsdom
import * as api from "@/lib/api";
import {
  type MissionControlResponse,
  type OnboardingAgentKind,
  OnboardingAgentRunSchema,
  type OnboardingAgentStatus,
  type OnboardingAgentsState,
  type OnboardingStateResponse,
  OnboardingStateResponseSchema,
} from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingFlow } from "./OnboardingFlow";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchOnboardingState: vi.fn(),
  fetchOnboardingAgents: vi.fn(() => new Promise(() => {})),
  startOnboardingAgents: vi.fn(),
  completeOnboarding: vi.fn(),
}));
// The dropzone draws on a canvas, which jsdom does not have.
vi.mock("@/components/ui/magnetic-dropzone", () => ({
  MagneticDropzone: () => null,
  formatUploadSuccessMessage: () => "",
}));

const NOW = "2026-01-01T00:00:00.000Z";
const NO_AGENTS: OnboardingAgentsState = { conversion: null, research: null };

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api.startOnboardingAgents).mockReset();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function onboardingState(authenticated: boolean): OnboardingStateResponse {
  return OnboardingStateResponseSchema.parse({
    onboarded: false,
    providers: [
      {
        provider: "claude",
        binary: "claude",
        installed: true,
        resolvedPath: "/usr/bin/claude",
        authenticated,
        loginCommand: "claude auth login",
        logoutSupported: true,
        models: [
          { id: "opus", label: "Opus", favorite: false, thinkingLevels: ["low", "medium", "high"] },
        ],
      },
    ],
    profile: null,
    baseResume: {
      id: "resume",
      kind: "base_resume",
      title: "Resume.pdf",
      content: "Jordan Lee",
      sourceUrl: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    supportingDocs: [],
    agents: NO_AGENTS,
  });
}

function run(kind: OnboardingAgentKind, status: OnboardingAgentStatus) {
  return OnboardingAgentRunSchema.parse({
    id: kind,
    kind,
    title: kind,
    status,
    provider: "claude",
    model: "opus",
    error: status === "failed" ? "Stopped" : null,
    startedAt: NOW,
    updatedAt: NOW,
  });
}

async function renderFlow(state: OnboardingStateResponse, onCompleted = vi.fn()) {
  vi.mocked(api.fetchOnboardingState).mockResolvedValue(state);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <OnboardingFlow onCompleted={onCompleted} />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("article")).not.toBeNull();
  });
}

function button(name: string | RegExp): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((item) => {
    const label = item.getAttribute("aria-label") ?? item.textContent ?? "";
    return typeof name === "string" ? label === name : name.test(label);
  });
}

async function click(name: string | RegExp) {
  const target = button(name);
  if (!target) throw new Error(`Missing button ${name}`);
  await act(async () => target.click());
}

function heading(): string | null | undefined {
  return container.querySelector("h1")?.textContent;
}

/** What the server pushes over SSE as the agents work. */
async function pushAgents(agents: OnboardingAgentsState) {
  await act(async () => {
    queryClient.setQueryData<OnboardingStateResponse>(
      api.queryKeys.onboarding,
      (prev) => prev && { ...prev, agents },
    );
    // The query client tells its observers on the next task.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function fillPersonalInfo() {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  for (const [id, value] of [
    ["fullName", "Jordan Lee"],
    ["email", "jordan@example.com"],
    ["location", "Toronto"],
  ]) {
    const field = container.querySelector(`#onboard-${id}`);
    await act(async () => {
      setter?.call(field, value);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

describe("OnboardingFlow", () => {
  it("offers Continue on step 1 only once a provider is signed in", async () => {
    await renderFlow(onboardingState(false));
    expect(button("Continue")).toBeUndefined();
    expect(button("Next step")?.disabled).toBe(true);
    expect(container.textContent).toContain("Sign in to any provider above to continue");

    vi.mocked(api.fetchOnboardingState).mockResolvedValue(onboardingState(true));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(button("Continue")?.disabled).toBe(false);
    });
    expect(button("Next step")?.disabled).toBe(false);
    expect(container.textContent).not.toContain("Sign in to any provider above to continue");
  });

  it("holds step 3 until both agents finish", async () => {
    vi.mocked(api.startOnboardingAgents).mockImplementation(async (input) => ({
      conversion: run("resume_conversion", "running"),
      research: input?.kinds?.includes("resume_research")
        ? run("resume_research", "running")
        : null,
    }));
    await renderFlow(onboardingState(true));
    await click("Continue");
    await click("Continue");
    expect(heading()).toBe("Prepare your profile");
    expect(button("Next step")?.disabled).toBe(true);

    await click("Start agents");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector('[aria-label="resume_research"]')).not.toBeNull();
    });
    expect(api.startOnboardingAgents).toHaveBeenCalledWith(
      expect.objectContaining({
        kinds: ["resume_research"],
        provider: "claude",
        model: "opus",
        thinkingLevel: "medium",
      }),
    );

    const expectBlocked = () => {
      expect(heading()).toBe("Preparing your profile");
      expect(button("Preparing profile...")?.disabled).toBe(true);
      expect(button("Continue")).toBeUndefined();
      expect(button("Next step")?.disabled).toBe(true);
      expect(button(/^Go to step 4/)?.disabled).toBe(true);
      expect(container.querySelector("#onboard-email")).toBeNull();
    };
    expectBlocked();

    const conversion = run("resume_conversion", "succeeded");
    await pushAgents({ conversion, research: run("resume_research", "running") });
    expectBlocked();

    await pushAgents({ conversion, research: run("resume_research", "failed") });
    expect(heading()).toBe("Check your details");
    expect(container.querySelector("#onboard-email")).not.toBeNull();
    expect(button("Continue")?.disabled).toBe(false);
    expect(button("Next step")?.disabled).toBe(false);
  });

  it("closes the later steps again while an agent re-runs", async () => {
    await renderFlow(onboardingState(true));
    await pushAgents({
      conversion: run("resume_conversion", "succeeded"),
      research: run("resume_research", "succeeded"),
    });
    await click("Continue");
    await click("Continue");
    await fillPersonalInfo();
    await click("Continue");
    expect(heading()).toBe("What roles are you looking for?");

    await click(/^Go to step 3/);
    expect(button(/^Go to step 4/)?.disabled).toBe(false);
    await pushAgents({
      conversion: run("resume_conversion", "running"),
      research: run("resume_research", "succeeded"),
    });
    expect(button(/^Go to step 4/)?.disabled).toBe(true);
  });

  it("finishes setup from the free connections step, after supporting documents", async () => {
    const missionControl = {} as MissionControlResponse;
    vi.mocked(api.completeOnboarding).mockResolvedValue(missionControl);
    const onCompleted = vi.fn();
    await renderFlow(onboardingState(true), onCompleted);
    await pushAgents({
      conversion: run("resume_conversion", "succeeded"),
      research: run("resume_research", "succeeded"),
    });
    await click("Continue");
    await click("Continue");
    await fillPersonalInfo();
    await click("Continue");
    await click("Continue");
    await click("Continue");
    expect(heading()).toBe("Supporting documents");
    expect(button("Finish setup")).toBeUndefined();

    await click("Continue");
    expect(heading()).toBe("Free add-ons in Settings");
    expect(container.querySelector('nav[aria-label="Step 7 of 7"]')).not.toBeNull();
    expect(button("Continue")).toBeUndefined();
    expect(button("Next step")?.disabled).toBe(true);
    expect(api.completeOnboarding).not.toHaveBeenCalled();

    await click("Finish setup");
    await vi.waitFor(() => expect(onCompleted).toHaveBeenCalledWith(missionControl));
    expect(api.completeOnboarding).toHaveBeenCalledOnce();
  });

  it("lets a failed start be tried again for the agent that never began", async () => {
    vi.mocked(api.startOnboardingAgents)
      .mockResolvedValueOnce({ conversion: run("resume_conversion", "running"), research: null })
      .mockRejectedValueOnce(new Error("Server unavailable"))
      .mockImplementation(() => new Promise(() => {}));
    await renderFlow(onboardingState(true));
    await click("Continue");
    await click("Continue");
    await click("Start agents");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector('[role="alert"]')?.textContent).toBe("Server unavailable");
    });
    expect(button("Preparing profile...")?.disabled).toBe(true);

    await pushAgents({ conversion: run("resume_conversion", "succeeded"), research: null });
    await click("Start agents");
    expect(vi.mocked(api.startOnboardingAgents).mock.lastCall?.[0]).toMatchObject({
      kinds: ["resume_research"],
    });
  });
});
