// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeConnectionsStep } from "./FreeConnectionsStep";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<FreeConnectionsStep />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function rows(): HTMLElement[] {
  return Array.from(container.querySelectorAll("li"));
}

describe("FreeConnectionsStep", () => {
  it("lists iMessage, Gmail, then logo.dev", () => {
    expect(rows().map((row) => row.textContent)).toEqual([
      "Your own iMessage AI assistant. Text it anytime to ask about applications or check status.",
      "Automatic inbox tracking with Gmail. See confirmations, interviews, and rejections as they arrive.",
      "Crisp company logos with logo.dev. Upgrade every company avatar across your board for free.",
    ]);
  });

  it("asks for nothing and loads no remote image", () => {
    expect(container.querySelector("button, input, textarea, select, a, img")).toBeNull();
    expect(rows().every((row) => row.querySelector("svg"))).toBe(true);
  });

  it("reveals one row at a time", () => {
    expect(
      rows().map((row) => [
        row.classList.contains("connection-showcase-enter"),
        row.style.animationDelay,
      ]),
    ).toEqual([
      [true, "120ms"],
      [true, "620ms"],
      [true, "1120ms"],
    ]);
  });
});
