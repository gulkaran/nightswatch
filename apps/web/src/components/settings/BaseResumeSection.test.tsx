// @vitest-environment jsdom
import {
  type KnowledgeDoc,
  OnboardingAgentRunSchema,
  type OnboardingAgentStatus,
  type ProviderHealth,
} from "@nightswatch/shared";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BaseResumeSectionProps } from "./BaseResumeSection";
import { ProfileSettingsPage, createProfileDraft } from "./ProfileDiscoveryPages";

// pdf.js draws on a canvas, which jsdom does not have.
vi.mock("@/components/ResumePdfPreview", () => ({
  ResumePdfPreview: ({ pdfUrl, altPrefix }: { pdfUrl: string; altPrefix: string }) => (
    <img src={pdfUrl} alt={`${altPrefix} page 1`} />
  ),
}));

const NOW = "2026-01-01T00:00:00.000Z";
const RESUME: KnowledgeDoc = {
  id: "resume",
  kind: "base_resume",
  title: "Jordan_Lee.pdf",
  content: "Jordan Lee",
  sourceUrl: null,
  updatedAt: NOW,
};
const PROVIDER: ProviderHealth = {
  provider: "claude",
  binary: "claude",
  installed: true,
  enabled: true,
  resolvedPath: "/usr/bin/claude",
  authenticated: true,
  loginCommand: "claude auth login",
  logoutSupported: true,
  models: ["opus", "sonnet"].map((id) => ({
    id,
    label: id,
    favorite: false,
    thinkingLevels: ["low", "medium", "high"],
  })),
} as ProviderHealth;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function conversion(status: OnboardingAgentStatus) {
  const failed = status === "failed";
  return OnboardingAgentRunSchema.parse({
    id: "conv-1",
    kind: "resume_conversion",
    title: "Convert resume to LaTeX",
    status,
    provider: "claude",
    model: "opus",
    stepNumber: 2,
    totalSteps: 5,
    steps: [
      {
        id: "compile",
        label: "Compiling LaTeX",
        status: failed ? "failed" : status === "succeeded" ? "done" : "running",
        detail: failed ? "Missing brace" : null,
        timestamp: NOW,
      },
    ],
    doneLabel: status === "succeeded" ? "Converted to LaTeX · 1 page · 97% fill" : null,
    error: failed ? "Resume did not compile" : null,
    startedAt: NOW,
    updatedAt: NOW,
  });
}

function renderPage(
  overrides: Partial<BaseResumeSectionProps> = {},
  supportingDocs: KnowledgeDoc[] = [],
) {
  const props: BaseResumeSectionProps = {
    baseResume: RESUME,
    conversion: null,
    conversionRoute: null,
    providers: [],
    isUploading: false,
    isRetrying: false,
    error: null,
    onReplaceBaseResume: vi.fn(),
    onRetryConversion: vi.fn(),
    ...overrides,
  };
  act(() =>
    root.render(
      <ProfileSettingsPage
        draft={createProfileDraft(null)}
        baseResumeSection={props}
        supportingDocs={supportingDocs}
        stories={[]}
        onSaveProfile={vi.fn()}
        onUploadSupportingDoc={vi.fn()}
        onDeleteSupportingDoc={vi.fn()}
        onCreateStory={vi.fn()}
        onDeleteStory={vi.fn()}
      />,
    ),
  );
  return props;
}

function section(title: string): HTMLElement {
  const match = Array.from(container.querySelectorAll("section")).find(
    (item) => item.querySelector("h2")?.textContent === title,
  );
  if (!match) throw new Error(`Missing section ${title}`);
  return match;
}

function button(text: string): HTMLButtonElement {
  const match = Array.from(section("Base resume").querySelectorAll("button")).find((item) =>
    item.textContent?.includes(text),
  );
  if (!match) throw new Error(`Missing button ${text}`);
  return match;
}

function preview() {
  return container.querySelector('img[alt="Base resume page 1"]');
}

function chooseFile(file: File) {
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Upload base resume PDF"]',
  );
  if (!input) throw new Error("Missing file input");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function dropFile(file: File) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files: [file] } });
  act(() => {
    section("Base resume").dispatchEvent(event);
  });
  return event;
}

const pdf = () => new File(["%PDF-1.7"], "New.pdf", { type: "application/pdf" });
const docx = () => new File(["doc"], "New.docx");

it("puts the base resume first and keeps it out of Documents & stories", () => {
  renderPage({}, [{ ...RESUME, id: "doc", kind: "uploaded_doc", title: "Notes.md" }]);
  const headings = Array.from(container.querySelectorAll("h2")).map((item) => item.textContent);
  expect(headings.slice(0, 2)).toEqual(["Base resume", "Contact & links"]);
  const documents = section("Documents & stories");
  expect(documents.querySelectorAll("li")).toHaveLength(1);
  expect(documents.textContent).toContain("Notes.md");
  expect(documents.textContent).not.toContain("Jordan_Lee.pdf");

  renderPage();
  expect(section("Documents & stories").querySelector("ul")).toBeNull();
});

it("shows a collapsed PDF row that expands to the preview", () => {
  renderPage();
  const trigger = button("Jordan_Lee.pdf");
  expect(trigger.querySelector('[data-slot="attachment-icon"]')?.textContent).toBe("PDF");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(preview()).toBeNull();

  act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(preview()?.getAttribute("src")).toBe("/api/onboarding/resume.pdf");
});

it("uploads a chosen or dropped PDF and refuses other files", () => {
  const { onReplaceBaseResume } = renderPage();
  chooseFile(docx());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("New.docx");
  dropFile(docx());
  expect(onReplaceBaseResume).not.toHaveBeenCalled();

  const chosen = pdf();
  chooseFile(chosen);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(onReplaceBaseResume).toHaveBeenLastCalledWith(chosen);

  const dropped = pdf();
  dropFile(dropped);
  expect(onReplaceBaseResume).toHaveBeenLastCalledWith(dropped);
  expect(onReplaceBaseResume).toHaveBeenCalledTimes(2);
});

it("offers an upload when there is no base resume", () => {
  renderPage({ baseResume: null });
  expect(button("Upload PDF").disabled).toBe(false);
  expect(button("Drop a PDF here")).toBeDefined();
});

it("opens for a new conversion, blocks another upload, and stays open on the new PDF", () => {
  renderPage();
  const { onReplaceBaseResume } = renderPage({ conversion: conversion("running") });
  const trigger = button("Jordan_Lee.pdf");
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(trigger.textContent).toContain("Working for");
  expect(trigger.textContent).toContain("Step 2 of 5");
  expect(section("Base resume").textContent).toContain("Compiling LaTeX");
  expect(button("Replace PDF").disabled).toBe(true);
  expect(dropFile(pdf()).defaultPrevented).toBe(true);
  expect(onReplaceBaseResume).not.toHaveBeenCalled();

  renderPage({ conversion: conversion("succeeded") });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(trigger.textContent).toContain("Converted to LaTeX · 1 page · 97% fill");
  expect(preview()).not.toBeNull();
});

it("shows why a conversion failed and retries it on the saved route", () => {
  const { onRetryConversion } = renderPage({
    conversion: conversion("failed"),
    providers: [PROVIDER],
    conversionRoute: { provider: "claude", model: "sonnet", thinkingLevel: "high" },
  });
  const text = section("Base resume").textContent;
  expect(text).toContain("Resume did not compile");
  expect(text).toContain("Missing brace");

  act(() => button("Retry").click());
  expect(onRetryConversion).toHaveBeenCalledWith({
    provider: "claude",
    model: "sonnet",
    thinkingLevel: "high",
  });
});
