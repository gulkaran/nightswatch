// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "./clipboard";

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const originalExecCommandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");

function setNavigatorClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value,
    configurable: true,
    writable: true,
  });
}

function setDocumentExecCommand(value: unknown) {
  Object.defineProperty(document, "execCommand", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }

  if (originalExecCommandDescriptor) {
    Object.defineProperty(document, "execCommand", originalExecCommandDescriptor);
  } else {
    Reflect.deleteProperty(document, "execCommand");
  }

  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("copyToClipboard", () => {
  it("copies text via navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn(async () => {});
    const execCommand = vi.fn(() => true);
    setNavigatorClipboard({ writeText });
    setDocumentExecCommand(execCommand);

    const copied = await copyToClipboard("http://192.168.1.42:4321");

    expect(copied).toBe(true);
    expect(writeText).toHaveBeenCalledWith("http://192.168.1.42:4321");
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("falls back to document.execCommand when navigator.clipboard is unavailable and restores focus", async () => {
    setNavigatorClipboard(undefined);

    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    let copiedValue: string | null = null;
    let wasReadOnly = false;
    let selectedLength = 0;

    const execCommand = vi.fn((command: string) => {
      expect(command).toBe("copy");
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement) {
        copiedValue = active.value;
        wasReadOnly = active.readOnly;
        selectedLength = active.selectionEnd - active.selectionStart;
      }
      return true;
    });
    setDocumentExecCommand(execCommand);

    const copied = await copyToClipboard("PAIR-9876");

    expect(copied).toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(copiedValue).toBe("PAIR-9876");
    expect(wasReadOnly).toBe(true);
    expect(selectedLength).toBe("PAIR-9876".length);
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("falls back to document.execCommand when navigator.clipboard.writeText rejects", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("NotAllowedError");
    });
    const execCommand = vi.fn(() => true);
    setNavigatorClipboard({ writeText });
    setDocumentExecCommand(execCommand);

    const copied = await copyToClipboard("codex login");

    expect(copied).toBe(true);
    expect(writeText).toHaveBeenCalledWith("codex login");
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("returns false when both navigator.clipboard and document.execCommand fail", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("Unavailable");
    });
    const execCommand = vi.fn(() => false);
    setNavigatorClipboard({ writeText });
    setDocumentExecCommand(execCommand);

    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();

    const copied = await copyToClipboard("secret-code");

    expect(copied).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("returns false when navigator.clipboard is missing and execCommand is unavailable", async () => {
    setNavigatorClipboard(undefined);
    setDocumentExecCommand(undefined);

    const copied = await copyToClipboard("secret-code");

    expect(copied).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});
