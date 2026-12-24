// @vitest-environment jsdom
import { type ProviderHealth, ProviderHealthSchema } from "@nightswatch/shared";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingProvidersStep } from "./OnboardingProvidersStep";

let container: HTMLDivElement;
let root: Root;
const writeText = vi.fn(async (_text: string) => {});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  writeText.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const LOGIN_COMMANDS = {
  codex: "codex login",
  claude: "claude auth login",
  agy: "agy login",
} as const;

function provider(
  name: ProviderHealth["provider"],
  overrides: Partial<ProviderHealth> = {},
): ProviderHealth {
  return ProviderHealthSchema.parse({
    provider: name,
    binary: name,
    installed: true,
    resolvedPath: `/usr/bin/${name}`,
    authenticated: false,
    authDetail: "Not signed in",
    loginCommand: LOGIN_COMMANDS[name],
    logoutSupported: name !== "agy",
    models: [{ id: "model", label: "Some Model", favorite: false }],
    ...overrides,
  });
}

async function renderStep(providers: ProviderHealth[]) {
  const onRefresh = vi.fn();
  await act(async () => {
    root.render(
      <OnboardingProvidersStep providers={providers} isRefreshing={false} onRefresh={onRefresh} />,
    );
  });
  return { onRefresh };
}

function card(name: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`article[aria-label="${name}"]`);
  if (!found) throw new Error(`Missing ${name} card`);
  return found;
}

function isMarkedConnected(name: string): boolean {
  return card(name).querySelector('[role="img"][aria-label="Connected"]') !== null;
}

describe("OnboardingProvidersStep", () => {
  it("marks only signed-in providers as connected, with nothing else to do on them", async () => {
    await renderStep([
      provider("codex", { authenticated: true, authDetail: "ChatGPT" }),
      provider("claude"),
      provider("agy", { authenticated: true, authDetail: null }),
    ]);

    expect(["Codex", "Claude", "Antigravity"].map(isMarkedConnected)).toEqual([true, false, true]);
    expect(card("Codex").querySelector("button")).toBeNull();
    expect(card("Antigravity").querySelector("button")).toBeNull();
    expect(card("Claude").textContent).toContain("claude auth login");
    expect(container.textContent).not.toContain("Sign out");
  });

  it("copies each provider's own sign-in command", async () => {
    await renderStep([provider("codex"), provider("claude"), provider("agy")]);
    expect(card("Antigravity").textContent).toContain("Sign in with Google");

    for (const name of ["Codex", "Claude", "Antigravity"]) {
      await act(async () => card(name).querySelector("button")?.click());
    }
    expect(writeText.mock.calls.flat()).toEqual(["codex login", "claude auth login", "agy login"]);
    expect(card("Claude").textContent).toContain("Copied");
    expect(card("Antigravity").textContent).toContain("Copied agy login");
    expect(card("Antigravity").textContent).toContain("Run in terminal");
  });

  it("offers the plain command instead of Google sign-in when the CLI is missing", async () => {
    await renderStep([provider("agy", { installed: false, resolvedPath: null })]);
    expect(card("Antigravity").textContent).toContain("agy login");
    expect(card("Antigravity").textContent).not.toContain("Sign in with Google");
  });

  it("leaves models and enable switches to Settings", async () => {
    await renderStep([provider("codex", { authenticated: true })]);
    expect(container.querySelector('[role="switch"]')).toBeNull();
    expect(container.textContent).not.toContain("Some Model");
  });

  it("checks again when the window regains focus, but only while it is on screen", async () => {
    const { onRefresh } = await renderStep([provider("codex")]);
    window.dispatchEvent(new Event("focus"));
    expect(onRefresh).toHaveBeenCalledOnce();

    await act(async () => root.render(null));
    window.dispatchEvent(new Event("focus"));
    expect(onRefresh).toHaveBeenCalledOnce();
  });
});
