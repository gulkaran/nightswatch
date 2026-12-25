// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./copy-button";

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const originalExecCommandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");

let container: HTMLDivElement;
let root: Root;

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

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();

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

  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CopyButton", () => {
  it("copies text, transitions to the green copied check state, and resets after 2000ms", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    setNavigatorClipboard({ writeText });

    await act(async () => {
      root.render(<CopyButton value="ABCD-1234" label="Copy pairing code" />);
    });

    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Copy pairing code");
    expect(button.getAttribute("title")).toBe("Copy pairing code");
    expect(button.getAttribute("data-copy-state")).toBe("idle");

    const getCheckSvg = () =>
      Array.from(button.querySelectorAll("svg")).find((svg) =>
        svg.querySelector('path[d="M4 12 9 17 20 6"]'),
      );
    expect(getCheckSvg()?.getAttribute("class")).toContain("opacity-0");

    await act(async () => {
      button.click();
    });

    expect(writeText).toHaveBeenCalledWith("ABCD-1234");
    expect(button.getAttribute("aria-label")).toBe("Copied");
    expect(button.getAttribute("title")).toBe("Copied");
    expect(button.getAttribute("data-copy-state")).toBe("copied");
    expect(button.className).toContain("text-success-foreground");
    expect(button.className).toContain("bg-success-surface");

    const copiedCheck = getCheckSvg();
    expect(copiedCheck?.getAttribute("class")).toContain("opacity-100");
    expect(copiedCheck?.getAttribute("class")).toContain("copy-check-enter");
    expect(copiedCheck?.querySelector("path")?.getAttribute("class")).toContain(
      "copy-check-stroke",
    );

    await act(async () => {
      vi.advanceTimersByTime(1999);
    });
    expect(button.getAttribute("data-copy-state")).toBe("copied");

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(button.getAttribute("data-copy-state")).toBe("idle");
    expect(button.getAttribute("aria-label")).toBe("Copy pairing code");
    expect(getCheckSvg()?.getAttribute("class")).toContain("opacity-0");
  });

  it("replays the copied timer and checkmark transition on repeat clicks", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    setNavigatorClipboard({ writeText });

    await act(async () => {
      root.render(
        <CopyButton
          value="http://10.0.0.5:4321"
          label="Copy Nightswatch address"
          copiedLabel="Address copied"
        />,
      );
    });

    const button = container.querySelector("button") as HTMLButtonElement;
    const getCheckSvg = () =>
      Array.from(button.querySelectorAll("svg")).find((svg) =>
        svg.querySelector('path[d="M4 12 9 17 20 6"]'),
      );

    await act(async () => {
      button.click();
    });
    const firstCheckSvg = getCheckSvg();
    expect(button.getAttribute("aria-label")).toBe("Address copied");

    await act(async () => {
      vi.advanceTimersByTime(1200);
      button.click();
    });
    const secondCheckSvg = getCheckSvg();
    expect(secondCheckSvg).not.toBe(firstCheckSvg);
    expect(button.getAttribute("data-copy-state")).toBe("copied");

    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(button.getAttribute("data-copy-state")).toBe("copied");

    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(button.getAttribute("data-copy-state")).toBe("idle");
  });

  it("shows a Copy manually alert when copying fails and clears it after 2000ms", async () => {
    vi.useFakeTimers();
    setNavigatorClipboard({
      writeText: vi.fn(async () => {
        throw new Error("Blocked");
      }),
    });
    setDocumentExecCommand(vi.fn(() => false));

    await act(async () => {
      root.render(<CopyButton value="linq signup" label="Copy linq signup" />);
    });

    const button = container.querySelector("button") as HTMLButtonElement;
    expect(container.querySelector('[role="alert"]')).toBeNull();

    await act(async () => {
      button.click();
    });

    expect(button.getAttribute("data-copy-state")).toBe("failed");
    expect(button.getAttribute("aria-label")).toBe("Copy linq signup");
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("Copy manually");

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(button.getAttribute("data-copy-state")).toBe("idle");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
