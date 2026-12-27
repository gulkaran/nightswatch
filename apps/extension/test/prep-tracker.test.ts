import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capturePrepProblem, lookupPrepProblem } from "../src/lib/engine.js";
import { launcherJob } from "../src/lib/launcher.js";
import type { FrameEvent, PanelRequest, PrepCaptureDraft, Reply } from "../src/lib/messages.js";
import {
  PREP_ARM_WINDOW_MS,
  createPrepTracker,
  detectAcceptedVerdict,
  extractPrepDraftFromDocument,
  isSubmitShortcut,
  isSubmitTriggerElement,
  normalizePrepLanguage,
} from "../src/lib/prep-tracker.js";

function makeDom(url: string, html: string) {
  return new JSDOM(`<!doctype html><html><head><title></title></head><body>${html}</body></html>`, {
    url,
  });
}

async function flushMutations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

const LEETCODE_URL = "https://leetcode.com/problems/two-sum/description/";
const NEETCODE_URL = "https://neetcode.io/problems/two-integer-sum";

const LEETCODE_BASE_HTML = `
  <div class="header">
    <a href="/problems/two-sum/">1. Two Sum</a>
    <div class="text-difficulty-easy">Easy</div>
  </div>
  <div data-track-load="description_content">
    <p>Given an array of integers <code>nums</code> and an integer <code>target</code>.</p>
    <script>window.__bad = true;</script>
  </div>
  <div class="stats">
    <span>Accepted</span><span>15.2M</span>
    <span>Submissions</span><span>28.4M</span>
    <span>Acceptance Rate</span><span>53.5%</span>
  </div>
  <div class="editor-toolbar">
    <button data-e2e-locator="code-editor-lang-selector">Python3</button>
    <button data-e2e-locator="console-run-button">Run</button>
    <button data-e2e-locator="console-submit-button"><span>Submit</span></button>
  </div>
  <div class="monaco-editor" data-mode-id="python">
    <div class="view-lines">
      <div class="view-line" style="top: 19px"><span>&nbsp;&nbsp;&nbsp;&nbsp;seen&nbsp;=&nbsp;{}</span></div>
      <div class="view-line" style="top: 0px"><span>def&nbsp;twoSum(nums,&nbsp;target):</span></div>
      <div class="view-line" style="top: 38px"><span>&nbsp;&nbsp;&nbsp;&nbsp;return&nbsp;[0,&nbsp;1]</span></div>
    </div>
  </div>
  <div id="result-mount"></div>
`;

const NEETCODE_BASE_HTML = `
  <header>
    <h1 class="problem-title">Two Integer Sum</h1>
    <span class="difficulty-badge">Medium</span>
  </header>
  <div class="question-content">
    <p>Return the indices of the two numbers that add up to target.</p>
  </div>
  <div class="editor-bar">
    <select aria-label="Language">
      <option value="cpp" selected>C++</option>
      <option value="python">Python</option>
    </select>
    <button type="button">Run Code</button>
    <button type="button">Submit</button>
  </div>
  <div class="cm-editor">
    <div class="cm-content">
      <div class="cm-line">vector&lt;int&gt;&nbsp;twoSum(vector&lt;int&gt;&amp;&nbsp;nums)&nbsp;{</div>
      <div class="cm-line">&nbsp;&nbsp;return&nbsp;{0,&nbsp;1};</div>
      <div class="cm-line">}</div>
    </div>
  </div>
  <div id="output-mount"></div>
`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("submit trigger and shortcut detection", () => {
  it("recognizes LeetCode and NeetCode submit buttons while ignoring Run buttons", () => {
    const lc = makeDom(LEETCODE_URL, LEETCODE_BASE_HTML);
    const submitSpan = lc.window.document.querySelector(
      '[data-e2e-locator="console-submit-button"] span',
    );
    const runBtn = lc.window.document.querySelector('[data-e2e-locator="console-run-button"]');
    expect(isSubmitTriggerElement(submitSpan, "leetcode")).toBe(true);
    expect(isSubmitTriggerElement(runBtn, "leetcode")).toBe(false);

    const disabledBtn = lc.window.document.createElement("button");
    disabledBtn.setAttribute("data-e2e-locator", "console-submit-button");
    disabledBtn.setAttribute("disabled", "");
    disabledBtn.textContent = "Submit";
    expect(isSubmitTriggerElement(disabledBtn, "leetcode")).toBe(false);

    const nc = makeDom(NEETCODE_URL, NEETCODE_BASE_HTML);
    const [ncRun, ncSubmit] = Array.from(nc.window.document.querySelectorAll(".editor-bar button"));
    expect(isSubmitTriggerElement(ncRun ?? null, "neetcode")).toBe(false);
    expect(isSubmitTriggerElement(ncSubmit ?? null, "neetcode")).toBe(true);

    const submissionsTab = nc.window.document.createElement("button");
    submissionsTab.textContent = "Submissions";
    expect(isSubmitTriggerElement(submissionsTab, "neetcode")).toBe(false);
  });

  it("recognizes Cmd+Enter and Ctrl+Enter shortcuts only", () => {
    const dom = makeDom(LEETCODE_URL, "");
    const Key = dom.window.KeyboardEvent;
    expect(isSubmitShortcut(new Key("keydown", { key: "Enter", metaKey: true }))).toBe(true);
    expect(isSubmitShortcut(new Key("keydown", { key: "Enter", ctrlKey: true }))).toBe(true);
    expect(isSubmitShortcut(new Key("keydown", { key: "Enter" }))).toBe(false);
    expect(
      isSubmitShortcut(new Key("keydown", { key: "Enter", metaKey: true, shiftKey: true })),
    ).toBe(false);
    expect(
      isSubmitShortcut(new Key("keydown", { key: "Enter", ctrlKey: true, altKey: true })),
    ).toBe(false);
    expect(isSubmitShortcut(new Key("keydown", { key: "'", metaKey: true }))).toBe(false);
  });
});

describe("accepted verdict detection", () => {
  it("detects LeetCode accepted verdicts with runtime and memory and ignores rejections or stats", () => {
    const dom = makeDom(LEETCODE_URL, LEETCODE_BASE_HTML);
    const doc = dom.window.document;
    // Stats footer says "Accepted 15.2M ... Acceptance Rate 53.5%" — must NOT trigger.
    expect(detectAcceptedVerdict(doc, "leetcode")).toEqual({
      accepted: false,
      runtime: null,
      memory: null,
    });

    const mount = doc.getElementById("result-mount") as HTMLElement;
    for (const rejection of ["Wrong Answer", "Time Limit Exceeded", "Runtime Error"]) {
      mount.innerHTML = `<div data-e2e-locator="submission-result">${rejection}</div>`;
      expect(detectAcceptedVerdict(doc, "leetcode").accepted).toBe(false);
    }

    mount.innerHTML = `
      <div data-e2e-locator="submission-detail">
        <span data-e2e-locator="submission-result">Accepted</span>
        <div><span>Runtime</span><span>4</span><span>ms</span></div>
        <div><span>Memory</span><span>16.4</span><span>MB</span></div>
      </div>
    `;
    expect(detectAcceptedVerdict(doc, "leetcode")).toEqual({
      accepted: true,
      runtime: "4 ms",
      memory: "16.4 MB",
    });

    // Fallback without data-e2e-locator
    mount.innerHTML = `
      <section class="submission-result-panel">
        <h3>Accepted</h3>
        <p>Runtime: 19 ms · Memory: 18.2 MB</p>
      </section>
    `;
    expect(detectAcceptedVerdict(doc, "leetcode")).toEqual({
      accepted: true,
      runtime: "19 ms",
      memory: "18.2 MB",
    });
  });

  it("detects NeetCode passing banners and rejects partial or 0/N failures", () => {
    const dom = makeDom(NEETCODE_URL, NEETCODE_BASE_HTML);
    const doc = dom.window.document;
    const mount = doc.getElementById("output-mount") as HTMLElement;

    mount.innerHTML = `<div class="test-result"><span>Passed</span><span>0/15 test cases</span></div>`;
    expect(detectAcceptedVerdict(doc, "neetcode").accepted).toBe(false);

    mount.innerHTML = `<div class="test-result"><span>Passed</span><span>14 / 15 test cases</span></div>`;
    expect(detectAcceptedVerdict(doc, "neetcode").accepted).toBe(false);

    mount.innerHTML = `<div class="submission-result"><h3>Wrong Answer</h3></div>`;
    expect(detectAcceptedVerdict(doc, "neetcode").accepted).toBe(false);

    mount.innerHTML = `<div class="test-result"><h3>All test cases passed</h3><span>28 ms</span><span>15.1 MB</span></div>`;
    expect(detectAcceptedVerdict(doc, "neetcode")).toEqual({
      accepted: true,
      runtime: "28 ms",
      memory: "15.1 MB",
    });

    mount.innerHTML = `<div class="submission-result"><span>Passed</span><span>15 / 15</span></div>`;
    expect(detectAcceptedVerdict(doc, "neetcode").accepted).toBe(true);
  });
});

describe("DOM draft extraction", () => {
  it("extracts full LeetCode metadata, sanitized HTML, ordered Monaco code, language, and metrics", () => {
    const dom = makeDom(LEETCODE_URL, LEETCODE_BASE_HTML);
    const doc = dom.window.document;
    const mount = doc.getElementById("result-mount") as HTMLElement;
    mount.innerHTML = `
      <div data-e2e-locator="submission-detail">
        <span data-e2e-locator="submission-result">Accepted</span>
        <div>Runtime: 3 ms</div>
        <div>Memory: 17.6 MB</div>
      </div>
    `;

    const draft = extractPrepDraftFromDocument(doc, LEETCODE_URL);
    expect(draft).toEqual({
      source: "leetcode",
      slug: "two-sum",
      url: "https://leetcode.com/problems/two-sum/",
      title: "Two Sum",
      difficulty: "easy",
      leetcodeNumber: 1,
      problemHtml:
        "<p>Given an array of integers <code>nums</code> and an integer <code>target</code>.</p>",
      solutionCode: "def twoSum(nums, target):\n    seen = {}\n    return [0, 1]",
      language: "python",
      runtime: "3 ms",
      memory: "17.6 MB",
    });
    // Ensure live DOM script wasn't touched (cloned before sanitizing)
    expect(doc.querySelector('[data-track-load="description_content"] script')).not.toBeNull();
  });

  it("prefers submission-code when present and supports CodeMirror, textarea, and title fallbacks", () => {
    const lc = makeDom(
      "https://leetcode.com/problems/lru-cache/submissions/12345/",
      `
        <div data-e2e-locator="submission-code"><pre><code class="language-typescript">class LRUCache {}</code></pre></div>
        <div class="monaco-editor"><div class="view-lines"><div class="view-line">stale editor</div></div></div>
      `,
    );
    lc.window.document.title = "146. LRU Cache - LeetCode";
    const lcDraft = extractPrepDraftFromDocument(
      lc.window.document,
      "https://leetcode.com/problems/lru-cache/submissions/12345/",
    );
    expect(lcDraft).toMatchObject({
      source: "leetcode",
      slug: "lru-cache",
      url: "https://leetcode.com/problems/lru-cache/",
      title: "LRU Cache",
      leetcodeNumber: 146,
      solutionCode: "class LRUCache {}",
      language: "typescript",
    });

    const nc = makeDom(NEETCODE_URL, NEETCODE_BASE_HTML);
    const ncDraft = extractPrepDraftFromDocument(nc.window.document, NEETCODE_URL);
    expect(ncDraft).toMatchObject({
      source: "neetcode",
      slug: "two-integer-sum",
      url: "https://neetcode.io/problems/two-integer-sum",
      title: "Two Integer Sum",
      difficulty: "medium",
      leetcodeNumber: null,
      language: "cpp",
      solutionCode: "vector<int> twoSum(vector<int>& nums) {\n  return {0, 1};\n}",
    });

    const fallback = makeDom(
      "https://neetcode.io/problems/best-time-to-buy-and-sell-stock",
      "<article><p>Find max profit.</p></article><textarea>function maxProfit() { return 0; }</textarea>",
    );
    const fbDraft = extractPrepDraftFromDocument(
      fallback.window.document,
      "https://neetcode.io/problems/best-time-to-buy-and-sell-stock",
    );
    expect(fbDraft).toMatchObject({
      title: "Best Time To Buy And Sell Stock",
      problemHtml: "<p>Find max profit.</p>",
      solutionCode: "function maxProfit() { return 0; }",
    });

    expect(
      extractPrepDraftFromDocument(fallback.window.document, "https://leetcode.com/problemset/"),
    ).toBeNull();
    expect(normalizePrepLanguage("C#")).toBe("csharp");
    expect(normalizePrepLanguage("Python3")).toBe("python");
    expect(normalizePrepLanguage("Golang")).toBe("go");
  });
});

describe("prep tracker submit-intent state machine", () => {
  it("stays silent on page load with a pre-existing Accepted badge and ignores Run clicks", async () => {
    const dom = makeDom(
      LEETCODE_URL,
      `${LEETCODE_BASE_HTML}
       <div data-e2e-locator="submission-detail">
         <span data-e2e-locator="submission-result">Accepted</span>
         <span>10 ms</span><span>16.2 MB</span>
       </div>`,
    );
    const onAccepted = vi.fn();
    const tracker = createPrepTracker(
      dom.window.document,
      dom.window as unknown as Window,
      onAccepted,
    );

    expect(tracker.state).toBe("idle");
    // Unrelated DOM mutations while idle do nothing
    const note = dom.window.document.createElement("div");
    note.textContent = "Accepted";
    dom.window.document.body.appendChild(note);
    await flushMutations();
    expect(onAccepted).not.toHaveBeenCalled();

    // Clicking Run does NOT arm the tracker
    const runBtn = dom.window.document.querySelector(
      '[data-e2e-locator="console-run-button"]',
    ) as HTMLButtonElement;
    runBtn.click();
    expect(tracker.state).toBe("idle");
    await flushMutations();
    expect(onAccepted).not.toHaveBeenCalled();

    tracker.destroy();
  });

  it("triggers once on Submit -> Accepted and returns to idle ready for future submissions", async () => {
    const dom = makeDom(LEETCODE_URL, LEETCODE_BASE_HTML);
    const doc = dom.window.document;
    const onAccepted = vi.fn();
    const tracker = createPrepTracker(doc, dom.window as unknown as Window, onAccepted);

    const submitBtn = doc.querySelector(
      '[data-e2e-locator="console-submit-button"]',
    ) as HTMLButtonElement;
    const mount = doc.getElementById("result-mount") as HTMLElement;

    submitBtn.click();
    expect(tracker.state).toBe("armed");

    // Failed attempt first does NOT trigger
    mount.innerHTML = `<div data-e2e-locator="submission-result">Wrong Answer</div>`;
    await flushMutations();
    expect(onAccepted).not.toHaveBeenCalled();
    expect(tracker.state).toBe("armed");

    // Passing verdict appears
    mount.innerHTML = `
      <div data-e2e-locator="submission-detail">
        <span data-e2e-locator="submission-result">Accepted</span>
        <div>Runtime: 2 ms</div>
        <div>Memory: 16.5 MB</div>
      </div>
    `;
    await flushMutations();

    // Subsequent mutations in the same result panel must not re-fire
    const chart = doc.createElement("div");
    chart.textContent = "Beats 98%";
    mount.appendChild(chart);
    await flushMutations();

    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(onAccepted).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "leetcode",
        slug: "two-sum",
        title: "Two Sum",
        leetcodeNumber: 1,
        difficulty: "easy",
        language: "python",
        runtime: "2 ms",
        memory: "16.5 MB",
        solutionCode: "def twoSum(nums, target):\n    seen = {}\n    return [0, 1]",
      }),
    );
    expect(tracker.state).toBe("idle");

    // Re-submitting while the old Accepted badge is STILL visible does NOT fire prematurely
    submitBtn.click();
    expect(tracker.state).toBe("armed");
    const spinner = doc.createElement("span");
    spinner.textContent = "Submitting...";
    doc.body.appendChild(spinner);
    await flushMutations();
    expect(onAccepted).toHaveBeenCalledTimes(1);

    // Old result clears -> new Accepted renders -> triggers cleanly a second time
    mount.innerHTML = `<div data-e2e-locator="submission-result">Pending</div>`;
    await flushMutations();
    expect(onAccepted).toHaveBeenCalledTimes(1);

    mount.innerHTML = `
      <div data-e2e-locator="submission-detail">
        <span data-e2e-locator="submission-result">Accepted</span>
        <div>Runtime: 0 ms</div>
        <div>Memory: 16.1 MB</div>
      </div>
    `;
    await flushMutations();
    expect(onAccepted).toHaveBeenCalledTimes(2);
    expect(onAccepted.mock.calls[1]?.[0]).toMatchObject({ runtime: "0 ms", memory: "16.1 MB" });

    tracker.destroy();
  });

  it("arms on Cmd/Ctrl+Enter, handles NeetCode pass verdict, and expires after 45s", async () => {
    vi.useFakeTimers();
    const dom = makeDom(NEETCODE_URL, NEETCODE_BASE_HTML);
    const doc = dom.window.document;
    const onAccepted = vi.fn();
    const tracker = createPrepTracker(doc, dom.window as unknown as Window, onAccepted);

    doc.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }),
    );
    expect(tracker.state).toBe("armed");

    // Expire the 45s arm window
    vi.advanceTimersByTime(PREP_ARM_WINDOW_MS + 1);
    expect(tracker.state).toBe("idle");

    const mount = doc.getElementById("output-mount") as HTMLElement;
    mount.innerHTML = `<div class="test-result"><h3>All test cases passed</h3></div>`;
    await flushMutations();
    expect(onAccepted).not.toHaveBeenCalled();

    // Clear and submit again via Ctrl+Enter
    mount.innerHTML = "";
    doc.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }),
    );
    expect(tracker.state).toBe("armed");

    mount.innerHTML = `<div class="test-result"><h3>All test cases passed</h3><span>21 ms</span><span>14.9 MB</span></div>`;
    await flushMutations();
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(onAccepted).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "neetcode",
        slug: "two-integer-sum",
        title: "Two Integer Sum",
        difficulty: "medium",
        language: "cpp",
        runtime: "21 ms",
        memory: "14.9 MB",
      }),
    );

    tracker.destroy();
  });

  it("preserves armed state across same-problem submission URL change and resets on SPA navigation to a new problem", async () => {
    const dom = makeDom(LEETCODE_URL, LEETCODE_BASE_HTML);
    const doc = dom.window.document;
    const win = dom.window;
    const onAccepted = vi.fn();
    const tracker = createPrepTracker(doc, win as unknown as Window, onAccepted);

    const submitBtn = doc.querySelector(
      '[data-e2e-locator="console-submit-button"]',
    ) as HTMLButtonElement;
    const mount = doc.getElementById("result-mount") as HTMLElement;

    // Arm on /problems/two-sum/description/, then LeetCode SPA-navigates to /problems/two-sum/submissions/999/
    submitBtn.click();
    expect(tracker.state).toBe("armed");
    win.history.pushState({}, "", "/problems/two-sum/submissions/999/");
    tracker.syncUrl();
    expect(tracker.state).toBe("armed");

    mount.innerHTML = `<span data-e2e-locator="submission-result">Accepted</span>`;
    await flushMutations();
    expect(onAccepted).toHaveBeenCalledTimes(1);

    // Arm on two-sum, then SPA-navigate to a DIFFERENT problem (valid-anagram) with a pre-existing Accepted badge
    mount.innerHTML = "";
    submitBtn.click();
    expect(tracker.state).toBe("armed");

    win.history.pushState({}, "", "/problems/valid-anagram/description/");
    tracker.syncUrl();
    expect(tracker.state).toBe("idle");

    mount.innerHTML = `<span data-e2e-locator="submission-result">Accepted</span>`;
    await flushMutations();
    expect(onAccepted).toHaveBeenCalledTimes(1);

    tracker.destroy();
  });
});

describe("engine prep endpoints and background worker plumbing", () => {
  it("calls /api/extension/prep/lookup and /api/extension/prep/capture with Bearer auth", async () => {
    const sent: { url: string; method?: string; auth: string | null; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push({
        url,
        method: init?.method,
        auth: new Headers(init?.headers).get("authorization"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      if (url.endsWith("/lookup")) {
        return Response.json({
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
          suggestedLists: ["Blind 75"],
          leetcodeNumber: 1,
          videoUrl: null,
          knownPatterns: ["Arrays & Hashing"],
          knownCompanies: ["Google"],
        });
      }
      return Response.json({
        pageId: "page-1",
        title: "Two Sum",
        created: true,
        pagePath: "/prep/dsa/page-1",
      });
    });

    const conn = { engineUrl: "http://127.0.0.1:3000", token: "nwx_test" };
    const lookup = await lookupPrepProblem(conn, {
      source: "leetcode",
      slug: "two-sum",
      url: "https://leetcode.com/problems/two-sum/",
      title: "Two Sum",
      difficulty: "easy",
    });
    expect(lookup.suggestedTitle).toBe("Two Sum");

    const captured = await capturePrepProblem(conn, {
      source: "leetcode",
      slug: "two-sum",
      url: "https://leetcode.com/problems/two-sum/",
      title: "Two Sum",
      difficulty: "easy",
      leetcodeNumber: 1,
      notesMarkdown: "Use a hash map",
      patterns: ["Arrays & Hashing"],
      companies: ["Google"],
    });
    expect(captured).toEqual({
      pageId: "page-1",
      title: "Two Sum",
      created: true,
      pagePath: "/prep/dsa/page-1",
    });
    expect(sent.map((entry) => [entry.url, entry.method, entry.auth])).toEqual([
      ["http://127.0.0.1:3000/api/extension/prep/lookup", "POST", "Bearer nwx_test"],
      ["http://127.0.0.1:3000/api/extension/prep/capture", "POST", "Bearer nwx_test"],
    ]);
  });

  it("keeps launcherJob silent on LeetCode and NeetCode", () => {
    expect(launcherJob(new URL(LEETCODE_URL))).toBeNull();
    expect(launcherJob(new URL(NEETCODE_URL))).toBeNull();
  });

  it("wires frame.prep_accepted, tab.prep_pending, tab.prep_clear, tab.panel_close, and navigation cleanup in background.ts", async () => {
    type Listener = (
      event: FrameEvent | PanelRequest,
      sender: { id: string; tab?: { id: number }; frameId?: number; url?: string },
      respond: (reply: Reply<unknown>) => void,
    ) => void;

    let receive!: Listener;
    const session: Record<string, unknown> = {};
    const tabMessages = vi.fn().mockResolvedValue(true);
    const runtimeMessages = vi.fn().mockResolvedValue(undefined);
    const tabsGet = vi.fn().mockResolvedValue({ url: LEETCODE_URL });
    const historyListeners: ((details: { tabId: number; frameId: number; url: string }) => void)[] =
      [];
    const removedListeners: ((tabId: number) => void)[] = [];

    const unused = { addListener: vi.fn() };
    vi.stubGlobal("chrome", {
      runtime: {
        id: "ext",
        onMessage: {
          addListener(listener: Listener) {
            receive = listener;
          },
        },
        sendMessage: runtimeMessages,
      },
      tabs: {
        get: tabsGet,
        sendMessage: tabMessages,
        onRemoved: {
          addListener(fn: (tabId: number) => void) {
            removedListeners.push(fn);
          },
        },
      },
      webNavigation: {
        onCommitted: unused,
        onHistoryStateUpdated: {
          addListener(fn: (details: { tabId: number; frameId: number; url: string }) => void) {
            historyListeners.push(fn);
          },
        },
        onCompleted: unused,
      },
      alarms: { create: vi.fn(), clear: vi.fn(), onAlarm: unused },
      action: { onClicked: unused },
      storage: {
        local: {
          get: async () => ({}),
          set: async () => {},
          remove: async () => {},
        },
        session: {
          get: async (key?: string) => (key ? { [key]: session[key] } : { ...session }),
          set: async (update: Record<string, unknown>) => {
            Object.assign(session, update);
          },
          remove: async (key: string) => {
            delete session[key];
          },
        },
      },
    });

    vi.resetModules();
    await import("../src/background.js");

    const send = (message: FrameEvent | PanelRequest) =>
      new Promise<Reply<unknown>>((resolve) =>
        receive(message, { id: "ext", tab: { id: 42 }, frameId: 0, url: LEETCODE_URL }, resolve),
      );

    const draft: PrepCaptureDraft = {
      source: "leetcode",
      slug: "two-sum",
      url: "https://leetcode.com/problems/two-sum/",
      title: "Two Sum",
      difficulty: "easy",
      leetcodeNumber: 1,
      problemHtml: "<p>Two sum</p>",
      solutionCode: "def twoSum(): pass",
      language: "python",
      runtime: "4 ms",
      memory: "16.4 MB",
    };

    // 1. Accepted event stores capture, opens panel, and notifies open panels
    expect(await send({ kind: "frame.prep_accepted", draft })).toEqual({ ok: true, value: null });
    expect(session["prep:42"]).toMatchObject({ draft, trigger: "accepted" });
    expect(tabMessages).toHaveBeenCalledWith(42, { kind: "panel.show" }, { frameId: 0 });
    expect(runtimeMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "tab.prep_ready",
        tabId: 42,
        pending: expect.objectContaining({ draft, trigger: "accepted" }),
      }),
    );

    // 2. tab.prep_pending returns the stored accepted capture
    expect(await send({ kind: "tab.prep_pending", tabId: 42 })).toMatchObject({
      ok: true,
      value: { draft, trigger: "accepted" },
    });

    // 3. Same-slug SPA navigation (description -> submissions/123) preserves stored capture
    historyListeners[0]?.({
      tabId: 42,
      frameId: 0,
      url: "https://leetcode.com/problems/two-sum/submissions/12345/",
    });
    await flushMutations();
    expect(session["prep:42"]).toBeDefined();

    // 4. Different-slug SPA navigation clears stale capture
    historyListeners[0]?.({
      tabId: 42,
      frameId: 0,
      url: "https://leetcode.com/problems/valid-anagram/description/",
    });
    await flushMutations();
    expect(session["prep:42"]).toBeUndefined();

    // 5. Manual toolbar click on a prep page asks frame 0 frame.prep_read and returns trigger: "manual"
    tabMessages.mockResolvedValueOnce({ ok: true, value: draft });
    expect(await send({ kind: "tab.prep_pending", tabId: 42 })).toMatchObject({
      ok: true,
      value: { draft, trigger: "manual" },
    });
    expect(tabMessages).toHaveBeenLastCalledWith(42, { kind: "frame.prep_read" }, { frameId: 0 });

    // 6. Non-prep tab returns null on tab.prep_pending
    tabsGet.mockResolvedValueOnce({ url: "https://example.com/jobs/1" });
    expect(await send({ kind: "tab.prep_pending", tabId: 42 })).toEqual({ ok: true, value: null });

    // 7. tab.panel_close sends panel.hide to frame 0
    expect(await send({ kind: "tab.panel_close", tabId: 42 })).toEqual({ ok: true, value: null });
    expect(tabMessages).toHaveBeenLastCalledWith(42, { kind: "panel.hide" }, { frameId: 0 });

    // 8. tab.prep_clear and tabs.onRemoved clear prep:${tabId}
    await send({ kind: "frame.prep_accepted", draft });
    expect(session["prep:42"]).toBeDefined();
    expect(await send({ kind: "tab.prep_clear", tabId: 42 })).toEqual({ ok: true, value: null });
    expect(session["prep:42"]).toBeUndefined();

    await send({ kind: "frame.prep_accepted", draft });
    expect(session["prep:42"]).toBeDefined();
    removedListeners[0]?.(42);
    await flushMutations();
    expect(session["prep:42"]).toBeUndefined();
  });
});
