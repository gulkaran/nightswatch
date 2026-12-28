// @vitest-environment jsdom
import type { ExtensionPrepLookupResponse } from "@nightswatch/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingPrepCapture } from "../src/lib/messages.js";
import {
  PREP_AUTO_CLOSE_MS,
  type PrepCaptureHandlers,
  type PrepCaptureState,
  applyPrepLookup,
  createAutoClose,
  createPrepFormDraft,
  prepCaptureRequest,
  renderPrepCaptureView,
  renderPrepSavedView,
} from "../src/lib/prep-panel-view.js";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }));

const pending: PendingPrepCapture = {
  trigger: "accepted",
  capturedAt: 1,
  draft: {
    source: "leetcode",
    slug: "two-sum",
    url: "https://leetcode.com/problems/two-sum/",
    title: "Two Sum",
    difficulty: "easy",
    leetcodeNumber: 1,
    problemHtml: "<p>Given an array</p>",
    solutionCode: "class Solution:\n    pass",
    language: "python",
    runtime: "42 ms",
    memory: "16.4 MB",
  },
};

const lookup: ExtensionPrepLookupResponse = {
  existingPageId: null,
  existingTitle: null,
  existingPatterns: [],
  existingCompanies: [],
  existingTimeComplexity: null,
  existingSpaceComplexity: null,
  suggestedTitle: "Two Sum",
  suggestedDifficulty: "easy",
  suggestedPatterns: ["Arrays & Hashing"],
  suggestedCompanies: ["Google"],
  suggestedLists: [],
  leetcodeNumber: 1,
  videoUrl: null,
  knownPatterns: ["Arrays & Hashing", "Two Pointers", "Stack", "Trees", "Graphs"],
  knownCompanies: ["Google", "Meta"],
};

const existing: ExtensionPrepLookupResponse = {
  ...lookup,
  existingPageId: "page-1",
  existingTitle: "Two Sum",
  existingPatterns: ["arrays & hashing", "Hash Map"],
  existingTimeComplexity: "O(n)",
  existingSpaceComplexity: "O(n)",
};

function one<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Nothing matches ${selector}`);
  return found;
}

function buttonNamed(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
  );
  if (!found) throw new Error(`No button "${name}"`);
  return found;
}

function type(selector: string, value: string): void {
  const input = one<HTMLInputElement | HTMLTextAreaElement>(selector);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(selector: string, key: string, init: KeyboardEventInit = {}): void {
  one(selector).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
  );
}

function tags(kind: "patterns" | "companies"): (string | null)[] {
  return [...document.querySelectorAll(`[data-prep="${kind}"] .prep-tag__text`)].map(
    (el) => el.textContent,
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("capture view", () => {
  function mount(update: Partial<PrepCaptureState> = {}) {
    const draft = createPrepFormDraft(update.pending ?? pending);
    const state: PrepCaptureState = { pending, lookup, saving: false, draft, ...update };
    if (state.lookup) applyPrepLookup(draft, state.lookup);
    const handlers = {
      onSave: vi.fn<PrepCaptureHandlers["onSave"]>(),
      onSkip: vi.fn<PrepCaptureHandlers["onSkip"]>(),
      onOpenExisting: vi.fn<PrepCaptureHandlers["onOpenExisting"]>(),
    };
    document.body.replaceChildren(renderPrepCaptureView(state, handlers));
    return { state, handlers };
  }

  it("shows the captured problem with its code collapsed", () => {
    mount();
    expect(one("h1").textContent).toBe("#1 Two Sum");
    expect(one('[data-prep="difficulty"]').textContent).toBe("Easy");
    expect(one('[data-prep="status"]').textContent).toBe("Passed");
    expect(one(".prep-problem__metrics").textContent).toBe("42 ms · 16.4 MB");
    expect(one<HTMLDetailsElement>("details").open).toBe(false);
    expect(one("summary").textContent).toBe("Passing solution · Python");
    expect(one("pre code").textContent).toBe(pending.draft.solutionCode);
    expect(document.body.textContent).not.toContain("Updating existing page");
    expect(one('button[type="submit"]').textContent).toBe("Save to Nightswatch");
  });

  it("shows a manual capture without a verdict or code", () => {
    mount({
      lookup: null,
      lookupError: "offline",
      pending: {
        ...pending,
        trigger: "manual",
        draft: { ...pending.draft, leetcodeNumber: null, solutionCode: null },
      },
    });
    expect(one("h1").textContent).toBe("Two Sum");
    expect(one('[data-prep="status"]').textContent).toBe("Captured");
    expect(document.querySelector(".prep-problem__metrics")).toBeNull();
    expect(document.body.textContent).toContain("No code detected");
    expect(document.body.textContent).toContain("You can still save your notes");
  });

  it("pre-fills and links an existing page", () => {
    const { handlers } = mount({ lookup: existing });
    expect(document.body.textContent).toContain("Updating existing page");
    expect(one('button[type="submit"]').textContent).toBe("Update page");
    expect(tags("patterns")).toEqual(["arrays & hashing", "Hash Map"]);
    expect(one<HTMLInputElement>('[data-prep-field="timeComplexity"]').value).toBe("O(n)");
    buttonNamed("Open existing page in Nightswatch").click();
    expect(handlers.onOpenExisting).toHaveBeenCalledWith("page-1");
  });

  it("adds and removes tags from the keyboard, a paste, and suggestions", () => {
    mount();
    expect(tags("patterns")).toEqual(["Arrays & Hashing"]);
    const suggested = () =>
      [...document.querySelectorAll('[data-prep="patterns"] .prep-suggestion')].map(
        (el) => el.textContent,
      );
    expect(suggested()).toEqual(["Two Pointers", "Stack", "Trees"]);

    type("#prep-pattern", "Hash Map");
    press("#prep-pattern", "Enter");
    type("#prep-pattern", "hash map");
    press("#prep-pattern", ",");
    expect(tags("patterns")).toEqual(["Arrays & Hashing", "Hash Map"]);
    expect(one<HTMLInputElement>("#prep-pattern").value).toBe("");

    buttonNamed("Add Two Pointers").click();
    expect(suggested()).toEqual(["Stack", "Trees", "Graphs"]);
    buttonNamed("Remove Arrays & Hashing").click();
    expect(tags("patterns")).toEqual(["Hash Map", "Two Pointers"]);
    press("#prep-pattern", "Backspace");
    expect(tags("patterns")).toEqual(["Hash Map"]);

    buttonNamed("Add Meta").click();
    type("#prep-company", "Stripe, Uber");
    buttonNamed("Remove Google").click();
    expect(tags("companies")).toEqual(["Meta", "Stripe", "Uber"]);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])("saves on %o with Enter", (modifier) => {
    const { state, handlers } = mount();
    type("#prep-notes", "Store the complement.");
    type('[data-prep-field="timeComplexity"]', " O(n) ");
    type('[data-prep-field="spaceComplexity"]', "O(1)");
    type("#prep-company", "Meta");
    press("#prep-notes", "Enter");
    expect(handlers.onSave).not.toHaveBeenCalled();
    press("#prep-notes", "Enter", modifier);
    expect(handlers.onSave).toHaveBeenCalledTimes(1);
    expect(prepCaptureRequest(state)).toEqual({
      ...pending.draft,
      notesMarkdown: "Store the complement.",
      patterns: ["Arrays & Hashing"],
      companies: ["Google", "Meta"],
      timeComplexity: "O(n)",
      spaceComplexity: "O(1)",
    });
  });

  it("can't save twice while a save is in flight", () => {
    const { handlers } = mount({ saving: true });
    expect(one('button[type="submit"]').textContent).toBe("Saving…");
    press("#prep-notes", "Enter", { metaKey: true });
    expect(handlers.onSave).not.toHaveBeenCalled();
  });
});

describe("saved view", () => {
  function mount(created: boolean) {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const handlers = { onOpen: vi.fn(), onDone: vi.fn(), autoClose: createAutoClose(onClose) };
    const result = { pageId: "p", title: "Two Sum", created, pagePath: "/prep/dsa/p" };
    document.body.replaceChildren(renderPrepSavedView({ result, source: "leetcode" }, handlers));
    return { onClose, handlers };
  }

  it.each([
    [true, "Page created"],
    [false, "Page updated"],
  ])("confirms created=%s as %s", (created, title) => {
    const { handlers } = mount(created);
    expect(one("h1").textContent).toBe(title);
    expect(one(".prep-saved__text").textContent).toContain("Saved to Interview Prep · DSA");
    expect(document.querySelector("svg .prep-check__mark")).toBeTruthy();
    buttonNamed("Open in Nightswatch").click();
    buttonNamed("Done").click();
    expect(handlers.onOpen).toHaveBeenCalledTimes(1);
    expect(handlers.onDone).toHaveBeenCalledTimes(1);
  });

  it("holds the panel open while the pointer is over the card", () => {
    const { onClose } = mount(true);
    vi.advanceTimersByTime(1_000);
    one(".prep-saved").dispatchEvent(new Event("pointermove"));
    vi.advanceTimersByTime(10_000);
    expect(onClose).not.toHaveBeenCalled();
    one(".prep-saved").dispatchEvent(new Event("pointerleave"));
    vi.advanceTimersByTime(PREP_AUTO_CLOSE_MS - 1_001);
    expect(onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("side panel", () => {
  let waiting: PendingPrepCapture | null;
  let capture: () => Response;
  let lookupReply: () => Response | Promise<Response>;
  let requests: { path: string; body: unknown }[];
  let sent: string[];
  let created: string[];
  let emit: (message: unknown) => void;
  let navigate: () => void;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="app"></div>';
    waiting = pending;
    requests = [];
    sent = [];
    created = [];
    lookupReply = () => Response.json(lookup);
    capture = () =>
      Response.json({ pageId: "p", title: "Two Sum", created: true, pagePath: "/prep/dsa/p" });
    const connection = {
      engineUrl: "http://localhost:3000",
      pairing: { token: "token", deviceName: "test" },
    };
    vi.stubGlobal("chrome", {
      runtime: {
        id: "ext",
        getURL: (path: string) => path,
        onMessage: {
          addListener: (listener: (message: unknown, sender: unknown) => void) => {
            emit = (message) => listener(message, { id: "ext" });
          },
        },
        sendMessage: async ({ kind }: { kind: string }) => {
          sent.push(kind);
          if (kind === "tab.prep_clear") waiting = null;
          const values: Record<string, unknown> = {
            "frame.tab": 17,
            "tab.urls": { tabUrl: "https://leetcode.com/problems/two-sum/", frameUrls: [] },
            "tab.prep_pending": waiting,
          };
          return { ok: true, value: values[kind] ?? null };
        },
      },
      tabs: {
        sendMessage: async () => true,
        create: async ({ url }: { url: string }) => created.push(url),
        onUpdated: {
          addListener: (listener: (tabId: number, change: { url: string }) => void) => {
            navigate = () => listener(17, { url: "https://leetcode.com/problems/two-sum/x" });
          },
        },
      },
      storage: {
        local: { get: async () => ({ connection }) },
        onChanged: { addListener: vi.fn() },
      },
    });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      requests.push({ path, body: init.body ? JSON.parse(String(init.body)) : null });
      if (path.endsWith("/prep/lookup")) return lookupReply();
      if (path.endsWith("/prep/capture")) return capture();
      if (path.endsWith("/match")) return Response.json({ match: "unknown" });
      return Response.json({
        extension: {
          id: "ext",
          deviceName: "test",
          pairedAt: "2026-01-01T00:00:00Z",
          lastUsedAt: null,
        },
      });
    });
  });

  async function open() {
    await import("../src/sidepanel.js");
    await vi.advanceTimersByTimeAsync(1);
  }
  const paths = () => requests.map(({ path }) => path.replace("/api/extension", ""));

  it("captures, confirms, and closes itself", async () => {
    await open();
    expect(paths()).not.toContain("/match");
    expect(document.querySelector('[role="tab"]')).toBeNull();
    expect(one(".bar").textContent).toContain("Interview Prep");
    expect(document.activeElement).toBe(one("#prep-notes"));

    type("#prep-notes", "Hash the complement.");
    press("#prep-notes", "Enter", { metaKey: true });
    await vi.advanceTimersByTimeAsync(1);
    expect(requests.at(-1)?.body).toMatchObject({
      notesMarkdown: "Hash the complement.",
      patterns: ["Arrays & Hashing"],
      solutionCode: pending.draft.solutionCode,
    });
    expect(one("h1").textContent).toBe("Page created");
    expect(sent).toContain("tab.prep_clear");
    expect(sent).not.toContain("tab.panel_close");
    await vi.advanceTimersByTimeAsync(PREP_AUTO_CLOSE_MS);
    expect(sent.filter((kind) => kind === "tab.panel_close")).toHaveLength(1);
  });

  it("opens the saved page in a new tab", async () => {
    await open();
    one("button[type=submit]").click();
    await vi.advanceTimersByTimeAsync(1);
    buttonNamed("Open in Nightswatch").click();
    expect(created).toEqual(["http://localhost:3000/prep/dsa/p"]);
  });

  it("keeps the notes when a save fails, and retries", async () => {
    const succeed = capture;
    capture = () => Response.json({ error: "Database is locked" }, { status: 500 });
    await open();
    type("#prep-notes", "Keep me");
    one("button[type=submit]").click();
    await vi.advanceTimersByTimeAsync(1);
    expect(one('[role="alert"]').textContent).toBe("Database is locked");
    expect(one<HTMLTextAreaElement>("#prep-notes").value).toBe("Keep me");
    expect(sent).not.toContain("tab.prep_clear");
    capture = succeed;
    one("button[type=submit]").click();
    await vi.advanceTimersByTimeAsync(1);
    expect(one("h1").textContent).toBe("Page created");
  });

  it("keeps typing in place through a slow lookup and an address change", async () => {
    let answer: (response: Response) => void = () => {};
    lookupReply = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await open();
    type("#prep-notes", "Half a thought");
    one<HTMLTextAreaElement>("#prep-notes").setSelectionRange(4, 4);
    answer(Response.json(existing));
    await vi.advanceTimersByTimeAsync(1);
    expect(one('button[type="submit"]').textContent).toBe("Update page");

    waiting = { ...pending, trigger: "manual" };
    navigate();
    await vi.advanceTimersByTimeAsync(1);
    const notes = one<HTMLTextAreaElement>("#prep-notes");
    expect(notes.value).toBe("Half a thought");
    expect(notes.selectionStart).toBe(4);
    expect(document.activeElement).toBe(notes);
    expect(one('[data-prep="status"]').textContent).toBe("Passed");
  });

  it("still saves when the lookup fails", async () => {
    lookupReply = () => Response.json({ error: "nope" }, { status: 500 });
    await open();
    expect(document.body.textContent).toContain("You can still save your notes");
    one("button[type=submit]").click();
    await vi.advanceTimersByTimeAsync(1);
    expect(one("h1").textContent).toBe("Page created");
  });

  it.each(["Skip", "Close Nightswatch"])("%s drops the capture and closes", async (name) => {
    await open();
    buttonNamed(name).click();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.slice(-2)).toEqual(["tab.prep_clear", "tab.panel_close"]);
  });

  it("matches the tab as before, then switches when a problem passes", async () => {
    waiting = null;
    await open();
    expect(paths()).toContain("/match");
    expect(document.querySelectorAll('[role="tab"]')).toHaveLength(2);
    emit({ kind: "tab.prep_ready", tabId: 99, pending });
    expect(document.querySelector(".prep-capture")).toBeNull();
    emit({ kind: "tab.prep_ready", tabId: 17, pending });
    await vi.advanceTimersByTimeAsync(1);
    expect(one("h1").textContent).toBe("#1 Two Sum");
    expect(document.querySelector('[role="tab"]')).toBeNull();
  });
});
