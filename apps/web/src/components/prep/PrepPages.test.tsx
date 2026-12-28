// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { parseProblemSite } from "@/components/brand/ProblemSiteIcon";
import { applyPrepPatch } from "@/lib/prep-api";
import { byName, click, makeMissionControl, mountApp } from "@/test/mission-control";
import type {
  ExcalidrawElementSkeleton,
  convertToExcalidrawElements,
} from "@excalidraw/excalidraw/data/transform";
import {
  PREP_NODE_TYPES,
  PREP_ROOT_PAGE_IDS,
  type PrepDiagram,
  type PrepDocNode,
  PrepDsaMetaSchema,
  type PrepPageDetail,
  type PrepPageSummary,
  type PrepTrack,
  type PrepTrackIndexResponse,
} from "@nightswatch/shared";
import { Editor, type JSONContent } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrepCompanyStack } from "./PrepCompanyStack";
import { parseEmoji } from "./PrepPageIcon";
import { filterSlashItems } from "./PrepSlashMenu";
import { ProblemHtml } from "./ProblemHtml";
import { findUnlinkedPages } from "./UnlinkedPages";
import { PREVIEW_FONTS, embedPreviewFonts, sceneHasElements } from "./diagram-canvas";
import {
  applyRemoteDoc,
  insertPrepBlock,
  parsePrepDoc,
  prepBaseExtensions,
} from "./prep-extensions";
import { SYSTEM_DESIGN_STENCILS, stampStencil } from "./system-design-stencils";

// The real whiteboard needs a canvas, which jsdom does not have.
const canvas = vi.hoisted(() => ({ broken: false }));
vi.mock("./PrepDiagramCanvas", () => ({
  default: ({ name }: { name: string }) => {
    if (canvas.broken) throw new Error("Canvas failed");
    return <div data-testid="canvas">{name}</div>;
  },
}));

const NOW = "2026-12-24T15:00:00.000Z";

function makePage(overrides: Partial<PrepPageSummary> = {}): PrepPageSummary {
  return {
    id: "two-sum",
    parentId: PREP_ROOT_PAGE_IDS.dsa,
    track: "dsa",
    isRoot: false,
    title: "Two Sum",
    icon: null,
    status: "solved",
    patterns: ["Hash Map"],
    companies: ["Google"],
    difficulty: "easy",
    leetcodeNumber: 1,
    source: "leetcode",
    externalSlug: "two-sum",
    lists: [],
    childCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const text = (value: string): PrepDocNode => ({
  type: "paragraph",
  content: [{ type: "text", text: value }],
});

function makeDetail(
  page: PrepPageSummary,
  content: PrepDocNode[],
  overrides: Partial<PrepPageDetail> = {},
): PrepPageDetail {
  return {
    page,
    doc: { type: "doc", content },
    dsaMeta: null,
    ancestors: [],
    children: [],
    diagrams: [],
    ...overrides,
  };
}

function makeRoot(track: PrepTrack, content: PrepDocNode[], children: PrepPageSummary[] = []) {
  const page = makePage({
    id: PREP_ROOT_PAGE_IDS[track],
    parentId: null,
    track,
    isRoot: true,
    title: track === "dsa" ? "DSA" : "System Design",
    status: null,
    patterns: [],
    companies: [],
    difficulty: null,
    leetcodeNumber: null,
    source: null,
    externalSlug: null,
    childCount: children.length,
  });
  return makeDetail(page, content, { children });
}

const twoSum = makePage();
const lruCache = makePage({
  id: "lru-cache",
  title: "LRU Cache",
  difficulty: "medium",
  leetcodeNumber: 146,
  companies: [],
});

const urlShortener = makePage({
  id: "url-shortener",
  parentId: PREP_ROOT_PAGE_IDS.system_design,
  track: "system_design",
  title: "URL Shortener",
  icon: "🔗",
  patterns: ["Caching"],
  difficulty: null,
  leetcodeNumber: null,
  source: null,
  externalSlug: null,
});

const TWO_SUM_HTML =
  '<p>Given <code>nums</code>.</p><p><strong class="example">Example 1:</strong></p><pre><strong>Input:</strong> nums = [2,7], target = 9\n<strong>Output:</strong> [0,1]\n<strong>Explanation:</strong> 10<sup>4</sup> fits.</pre><p><strong class="example">Example 2:</strong></p><pre><strong>Input:</strong> nums = [3,3]\n<strong>Output:</strong> [0,1]</pre><p><strong>Constraints:</strong></p><ul><li>one</li></ul><p>&nbsp;</p><strong>Follow-up:</strong> Can you do better?';

/** An in-memory engine that answers the endpoints these pages call. */
function makeServer({ diagrams = [] }: { diagrams?: PrepDiagram[] } = {}) {
  const patches: { url: string; body: Record<string, unknown> }[] = [];
  const pages = [twoSum, lruCache];
  const root = makeRoot(
    "dsa",
    [text("Study plan"), { type: PREP_NODE_TYPES.childPage, attrs: { pageId: twoSum.id } }],
    pages,
  );
  const designRoot = {
    ...makeRoot("system_design", [
      text("Designs"),
      ...diagrams.map((diagram) => ({
        type: PREP_NODE_TYPES.diagram,
        attrs: { diagramId: diagram.id, title: diagram.title },
      })),
    ]),
    diagrams,
  };
  const card = {
    type: PREP_NODE_TYPES.problemCard,
    attrs: { title: "Two Sum", leetcodeNumber: 1, difficulty: "easy", problemHtml: TWO_SUM_HTML },
  };
  const dsaMeta = PrepDsaMetaSchema.parse({
    source: "leetcode",
    externalSlug: "two-sum",
    leetcodeNumber: 1,
    difficulty: "easy",
    url: "https://leetcode.com/problems/two-sum/",
    timeComplexity: "O(n)",
    spaceComplexity: "O(n)",
    language: null,
    problemHtml: null,
    solutionCode: null,
    videoUrl: null,
  });
  let detail = makeDetail(twoSum, [text("My notes"), card, { type: "paragraph" }], {
    dsaMeta,
    ancestors: [{ id: root.page.id, title: "DSA", icon: null, track: "dsa", isRoot: true }],
  });

  let design = makeDetail(urlShortener, [text("Design notes")]);

  const respond = (input: string, init?: RequestInit): unknown => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.startsWith("/api/prep/tracks/")) {
      const track = url.pathname.endsWith("dsa") ? "dsa" : "system_design";
      const query = url.searchParams.get("q")?.toLowerCase() ?? "";
      const index: PrepTrackIndexResponse = {
        root: track === "dsa" ? root : designRoot,
        pages:
          track === "dsa" ? pages.filter((page) => page.title.toLowerCase().includes(query)) : [],
        facets: { patterns: ["Hash Map"], companies: ["Google"], lists: [] },
      };
      return index;
    }
    if (url.pathname === `/api/prep/pages/${twoSum.id}`) {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patches.push({ url: url.pathname, body });
        detail = applyPrepPatch(detail, body);
        detail.page.updatedAt = new Date(Date.parse(NOW) + patches.length * 1000).toISOString();
      }
      return detail;
    }
    if (url.pathname === `/api/prep/pages/${urlShortener.id}`) {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patches.push({ url: url.pathname, body });
        design = applyPrepPatch(design, body);
      }
      return design;
    }
    return null;
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const body = respond(String(input), init);
    return body === null ? new Promise(() => {}) : Response.json(body);
  };
  return { fetchImpl, patches };
}

type App = Awaited<ReturnType<typeof mountApp>>;
let app: App | null = null;

/** Retries an assertion while requests, timers, and lazy chunks settle inside `act`. */
async function until(assertion: () => void) {
  await vi.waitFor(
    async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      assertion();
    },
    { timeout: 4000 },
  );
}

async function open(path: string, server = makeServer()) {
  app = await mountApp(path, makeMissionControl(), server.fetchImpl);
  await until(() => {
    if (!document.querySelector("main .prep-editor, main ul[aria-label='Matching pages']")) {
      throw new Error("The page has not loaded");
    }
  });
  return { app, server };
}

async function type(input: Element, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(target: Element, key: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

const sidebarLink = (name: string) =>
  byName(document.querySelector("nav[aria-label='Primary']") as HTMLElement, "a", name);

afterEach(() => {
  app?.unmount();
  app = null;
});

describe("sidebar", () => {
  it("lists both tracks and marks the open one", async () => {
    await open("/prep/system-design");
    const group = document.querySelector("section[aria-label='Interview Prep']");
    expect(Array.from(group?.querySelectorAll("a") ?? [], (link) => link.textContent)).toEqual([
      "DSA",
      "System Design",
    ]);
    expect(sidebarLink("System Design").getAttribute("aria-current")).toBe("page");
    expect(sidebarLink("DSA").getAttribute("aria-current")).toBeNull();
  });

  it("keeps the track marked on a page inside it", async () => {
    await open("/prep/two-sum");
    expect(sidebarLink("DSA").getAttribute("aria-current")).toBe("page");
  });
});

describe("track index", () => {
  it("shows the root document with live child rows, and lists pages it does not link", async () => {
    const { app } = await open("/prep/dsa");
    const editor = app.main().querySelector(".prep-editor") as HTMLElement;
    expect(editor.textContent).toContain("Study plan");
    const row = editor.querySelector("a[href='/prep/two-sum']");
    expect(row?.textContent).toMatch(/Two Sum.*Hash Map/);
    expect(row?.textContent).not.toMatch(/Easy|Solved|Google/);
    expect(row?.querySelector("[role='img'][aria-label='Easy']")?.textContent).toBe("🟢");
    expect(row?.querySelector("[role='img'][aria-label='Google']")).toBeTruthy();
    expect(app.main().querySelector("[aria-label='Filter by status']")).toBeNull();

    const unlinked = app.main().querySelector("[aria-label='Unlinked pages']");
    expect(unlinked?.textContent).toContain("LRU Cache");
    expect(unlinked?.textContent).not.toContain("Two Sum");
  });

  it("swaps the document for matching pages while a search is active", async () => {
    const { app } = await open("/prep/dsa");
    await type(byName(app.main(), "input", "Search pages"), "lru");
    await until(() => {
      expect(app.main().querySelector("[aria-label='Matching pages']")?.textContent).toContain(
        "LRU Cache",
      );
    });
    expect(app.location().search).toEqual({ q: "lru" });
    expect(app.main().querySelector(".prep-editor")).toBeNull();
    expect(app.main().querySelector("[aria-label='Matching pages']")?.textContent).not.toContain(
      "Two Sum",
    );

    await click(byName(app.main(), "button", "Remove Search filter"));
    await app.settle();
    expect(app.main().querySelector(".prep-editor")?.textContent).toContain("Study plan");
    expect((byName(app.main(), "input", "Search pages") as HTMLInputElement).value).toBe("");
  });

  it("offers a way out when nothing matches", async () => {
    app = await mountApp("/prep/dsa?q=zzz", makeMissionControl(), makeServer().fetchImpl);
    const { main } = app;
    await until(() => {
      expect(main().textContent).toContain("No pages match your current filters.");
    });
    await click(byName(main(), "button", "Clear filters"));
    await app.settle();
    expect(app.location().search).toEqual({});
  });
});

describe("page rows", () => {
  it("opens a page in this tab only", async () => {
    const { app } = await open("/prep/dsa");
    const openTab = vi.spyOn(window, "open").mockReturnValue(null);
    const link = app.main().querySelector(".prep-editor a[href='/prep/two-sum']") as HTMLElement;
    const { editor } = app.main().querySelector(".prep-editor") as Element & { editor: Editor };

    // jsdom has no layout, so ProseMirror cannot map a press to a position. Call its click
    // handlers directly, and check separately that a press on the row never reaches the editor.
    const event = new MouseEvent("click", { button: 0 });
    Object.defineProperty(event, "target", { value: link });
    editor.view.someProp("handleClick", (handle) => handle(editor.view, 0, event));
    const pressed = vi.fn();
    editor.view.dom.addEventListener("mousedown", pressed);
    link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(pressed).not.toHaveBeenCalled();

    await click(link);
    await until(() => expect(app.location().path).toBe("/prep/two-sum"));
    expect(openTab).not.toHaveBeenCalled();
    expect(link.getAttribute("target")).toBeNull();
    openTab.mockRestore();
  });
});

describe("diagrams", () => {
  const drawn = JSON.stringify({ elements: [{ id: "a", type: "rectangle" }] });
  const makeDiagram = (overrides: Partial<PrepDiagram> = {}): PrepDiagram => ({
    id: "diagram",
    pageId: PREP_ROOT_PAGE_IDS.system_design,
    title: "URL Shortener",
    sceneJson: JSON.stringify({ elements: [] }),
    svgPreview: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
  const openDiagram = (overrides?: Partial<PrepDiagram>) =>
    open("/prep/system-design", makeServer({ diagrams: [makeDiagram(overrides)] }));
  const whiteboard = () => document.querySelector("[data-testid='canvas']");
  afterEach(() => {
    canvas.broken = false;
  });

  it("opens the whiteboard for a drawing that has no preview yet", async () => {
    await openDiagram({ sceneJson: drawn });
    await until(() => expect(whiteboard()?.textContent).toBe("URL Shortener"));
  });

  it("shows a stored preview without opening the whiteboard", async () => {
    const { app } = await openDiagram({ sceneJson: drawn, svgPreview: "<svg></svg>" });
    await until(() => expect(app.main().querySelector("img[alt='URL Shortener']")).toBeTruthy());
    expect(whiteboard()).toBeNull();
  });

  it("invites drawing on a blank diagram", async () => {
    const { app } = await openDiagram();
    await until(() => byName(app.main(), "button", 'Click "Edit Diagram" to start drawing'));
    await click(byName(app.main(), "button", 'Click "Edit Diagram" to start drawing'));
    await until(() => expect(whiteboard()).toBeTruthy());
  });

  it("recovers from a whiteboard that fails to open", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    canvas.broken = true;
    const { app } = await openDiagram({ sceneJson: drawn });
    await until(() =>
      expect(app.main().querySelector("[role='alert']")?.textContent).toContain(
        "The whiteboard could not be opened.",
      ),
    );
    canvas.broken = false;
    await click(byName(app.main(), "button", "Retry"));
    await until(() => expect(whiteboard()).toBeTruthy());
    logged.mockRestore();
  });

  it("counts only elements that are still on the canvas", () => {
    expect(sceneHasElements(drawn)).toBe(true);
    expect(sceneHasElements('{"elements":[{"isDeleted":true}]}')).toBe(false);
    expect(sceneHasElements("not json")).toBe(false);
  });

  it("adds only the fonts a preview uses, from files Excalidraw ships", async () => {
    // Excalidraw's file names carry a hash, so an upgrade can rename them.
    for (const file of Object.values(PREVIEW_FONTS)) {
      expect(existsSync(`node_modules/@excalidraw/excalidraw/dist/prod/fonts/${file}`)).toBe(true);
    }
    const fetchFont = vi.fn(async () => new Response("font"));
    vi.stubGlobal("fetch", fetchFont);
    const svg = '<svg width="1"><text font-family="Excalifont, Xiaolai">Hi</text></svg>';
    expect(await embedPreviewFonts(svg)).toBe(
      `<svg width="1"><style>@font-face{font-family:"Excalifont";src:url(data:font/woff2;base64,${btoa("font")})}</style><text font-family="Excalifont, Xiaolai">Hi</text></svg>`,
    );
    expect(fetchFont).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe("page details", () => {
  it("edits a handwritten page's tags from the top bar, and saves each change", async () => {
    const { app, server } = await open("/prep/url-shortener");
    const details = () => app.main().querySelector("[aria-label='Page details']") as HTMLElement;
    const dialog = () => app.main().querySelector("[role='dialog']") as HTMLElement;
    const field = (label: string) =>
      byName(dialog(), "label", label).parentElement?.querySelector("input") as HTMLInputElement;
    expect(details().querySelector("button, input")).toBeNull();

    await click(byName(app.main(), "button", "Edit tags"));
    await type(field("Patterns"), "Hashing, caching");
    await press(field("Patterns"), "Enter");
    await until(() =>
      expect(server.patches.at(-1)?.body).toEqual({ patterns: ["Caching", "Hashing"] }),
    );
    expect(details().textContent).toContain("Hashing");
    await click(byName(dialog(), "button", "Remove Google"));
    await until(() => expect(server.patches.at(-1)?.body).toEqual({ companies: [] }));
    expect(details().querySelector("[aria-label='Google']")).toBeNull();

    // Text still in a field is kept when a press outside closes the popover.
    await act(async () => field("Companies").focus());
    await type(field("Companies"), "Stripe");
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(dialog()).toBeNull();
    await until(() => expect(server.patches.at(-1)?.body).toEqual({ companies: ["Stripe"] }));
  });

  it("shows an imported problem's tags without any way to edit them", async () => {
    const { app } = await open("/prep/two-sum");
    const details = app.main().querySelector("[aria-label='Page details']") as HTMLElement;
    expect(byName(details, "span", "Hash Map").className).toContain("text-info-foreground");
    expect(details.querySelector("button, input, svg.lucide")).toBeNull();
    expect(details.textContent).not.toMatch(/Solved|Easy|#1|Patterns|Companies/);
    expect(app.main().querySelector("[aria-label='Edit tags']")).toBeNull();
  });

  it("links to the problem with the logo of the site it is on", async () => {
    const { app } = await open("/prep/two-sum");
    const links = Array.from(app.main().querySelectorAll("a"));
    const problemLinks = links.filter((link) => link.textContent === "LeetCode");
    expect(problemLinks).toHaveLength(1);
    expect(problemLinks[0]?.getAttribute("href")).toBe("https://leetcode.com/problems/two-sum/");
    expect(problemLinks[0]?.querySelector("svg path[fill='#FFA116']")).toBeTruthy();

    expect(parseProblemSite("https://neetcode.io/problems/lru")?.site).toBe("neetcode");
    expect(parseProblemSite("https://www.leetcode.com/problems/lru")?.site).toBe("leetcode");
    expect(parseProblemSite("https://notleetcode.com/")).toBeNull();
  });

  it("stacks company logos and names each one", () => {
    const companies = ["Google", "Meta", "Stripe", "Uber", "Netflix", "Notion"];
    const html = renderToStaticMarkup(<PrepCompanyStack companies={companies} size="sm" />);
    const host = document.createElement("div");
    host.innerHTML = html;
    const logos = Array.from(host.querySelectorAll<HTMLElement>("[role='img']"));
    expect(logos.map((logo) => logo.getAttribute("aria-label"))).toEqual([
      "Google",
      "Meta",
      "Stripe",
      "Uber",
      "2 more: Netflix, Notion",
    ]);
    // Folded over its neighbors by a transform alone, so fanning out cannot move the layout.
    expect(logos.map((logo) => logo.style.getPropertyValue("--shift"))).toEqual([
      "0px",
      "-9px",
      "-18px",
      "-27px",
      "-36px",
    ]);
    expect(renderToStaticMarkup(<PrepCompanyStack companies={[]} />)).toBe("");
  });

  it("lets a System Design page pick, type, and remove its icon", async () => {
    const { app, server } = await open("/prep/url-shortener");
    const trigger = () => byName(app.main(), "button", "Change page icon");
    const picker = () => app.main().querySelector("[role='dialog']");
    expect(trigger().textContent).toBe("🔗");

    await click(trigger());
    await click(byName(app.main(), "button", "Cart"));
    expect(picker()).toBeNull();
    expect(trigger().textContent).toBe("🛒");
    expect(server.patches.at(-1)?.body).toEqual({ icon: "🛒" });

    await click(trigger());
    await type(byName(app.main(), "input", "Custom emoji"), "🚀 rocket");
    await click(byName(app.main(), "button", "Use"));
    await until(() => expect(server.patches.at(-1)?.body).toEqual({ icon: "🚀" }));

    await click(trigger());
    await click(byName(app.main(), "button", "Remove"));
    await until(() => expect(server.patches.at(-1)?.body).toEqual({ icon: null }));
    expect(trigger().textContent).toBe("");

    await click(trigger());
    await press(picker() as Element, "Escape");
    expect(picker()).toBeNull();
  });

  it("shows a fixed difficulty icon on a DSA page", async () => {
    const { app } = await open("/prep/two-sum");
    const title = byName(app.main(), "input", "Page title");
    const icon = title.parentElement?.querySelector("[role='img']");
    expect(icon?.getAttribute("aria-label")).toBe("Easy");
    expect(icon?.textContent).toBe("🟢");
    expect(icon?.closest("button")).toBeNull();
    expect(app.main().querySelector("[aria-label='Change page icon']")).toBeNull();
  });

  it("accepts only an emoji as a custom icon", () => {
    expect(parseEmoji(" 👩‍💻 dev")).toBe("👩‍💻");
    expect(parseEmoji("🇨🇦")).toBe("🇨🇦");
    expect(parseEmoji("abc")).toBeNull();
    expect(parseEmoji("")).toBeNull();
  });

  it("keeps presses in a problem statement away from the editor", async () => {
    const { app } = await open("/prep/two-sum");
    const { editor } = app.main().querySelector(".prep-editor") as Element & { editor: Editor };
    const seen = vi.fn(() => true);
    editor.registerPlugin(
      new Plugin({ props: { handleDOMEvents: { mousedown: seen, copy: seen } } }),
    );
    const statement = app.main().querySelector(".prep-problem-html") as HTMLElement;
    for (const name of ["mousedown", "copy"]) {
      const event = new Event(name, { bubbles: true, cancelable: true });
      statement.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(seen).not.toHaveBeenCalled();
    expect(statement.closest(".select-text.cursor-text")).toBeTruthy();

    // Selecting text must not select the card, or the next key typed would replace it.
    editor.view.focus();
    const before = editor.state.selection;
    document.getSelection()?.selectAllChildren(statement.querySelector("dd") as Element);
    document.dispatchEvent(new Event("selectionchange"));
    expect(editor.state.selection.eq(before)).toBe(true);
    expect(String(document.getSelection())).toContain("nums = [2,7]");
    expect(app.main().querySelector("[aria-label='Edit problem']")).toBeNull();
  });

  it("saves a new title without resetting the editor", async () => {
    const { app, server } = await open("/prep/two-sum");
    const editor = app.main().querySelector(".prep-editor");
    await type(byName(app.main(), "input", "Page title"), "Two Sum II");
    expect(app.main().querySelector("[aria-label='Breadcrumb']")?.textContent).toContain(
      "Two Sum II",
    );
    await until(() => expect(server.patches.at(-1)?.body).toEqual({ title: "Two Sum II" }));
    expect(app.main().querySelector(".prep-editor")).toBe(editor);
  });

  it("asks before deleting", async () => {
    const { app } = await open("/prep/two-sum");
    await click(byName(app.main(), "button", "Delete page"));
    await click(byName(app.main(), "button", "Cancel"));
    expect(app.location().path).toBe("/prep/two-sum");
  });
});

describe("editor document", () => {
  const editors: Editor[] = [];
  const makeEditor = (content: PrepDocNode[]) => {
    const editor = new Editor({
      extensions: prepBaseExtensions.filter((extension) => extension.name !== "placeholder"),
      content: { type: "doc", content: content as JSONContent[] },
    });
    editors.push(editor);
    return editor;
  };
  const types = (editor: Editor) => editor.getJSON().content.map((node) => node.type);
  afterEach(() => {
    for (const editor of editors.splice(0)) editor.destroy();
  });

  it("replaces an empty line with a block and leaves a line to type on", () => {
    const editor = makeEditor([{ type: "paragraph" }]);
    insertPrepBlock(editor, 1, { type: PREP_NODE_TYPES.solutionBlock });
    expect(types(editor)).toEqual([PREP_NODE_TYPES.solutionBlock, "paragraph"]);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("puts a block after a list instead of breaking the list", () => {
    const editor = makeEditor([
      { type: "bulletList", content: [{ type: "listItem", content: [text("one")] }] },
      text("after"),
    ]);
    insertPrepBlock(editor, 4, { type: PREP_NODE_TYPES.childPage, attrs: { pageId: "x" } });
    expect(types(editor)).toEqual(["bulletList", PREP_NODE_TYPES.childPage, "paragraph"]);
  });

  it("takes in a remote change without moving the cursor", () => {
    const editor = makeEditor([text("hello"), text("world")]);
    editor.commands.setTextSelection(4);
    const next = parsePrepDoc(
      { type: "doc", content: [text("hello"), text("new"), text("world")] },
      editor.schema,
    );
    if (!next) throw new Error("The document should parse");
    applyRemoteDoc(editor, next);
    expect(editor.getText({ blockSeparator: "|" })).toBe("hello|new|world");
    expect(editor.state.selection.from).toBe(4);
  });

  it("refuses a document with a block it does not know", () => {
    expect(parsePrepDoc({ type: "doc", content: [{ type: "fromTheFuture" }] })).toBeNull();
  });

  it("finds child pages linked at any depth", () => {
    const detail = makeRoot(
      "dsa",
      [
        {
          type: PREP_NODE_TYPES.callout,
          content: [{ type: PREP_NODE_TYPES.childPage, attrs: { pageId: "two-sum" } }],
        },
      ],
      [twoSum, lruCache],
    );
    expect(findUnlinkedPages(detail).map((page) => page.id)).toEqual(["lru-cache"]);
  });
});

describe("slash commands", () => {
  it("ranks matches in the name above matches in the keywords", () => {
    expect(filterSlashItems("pa")[0]?.command).toBe("page");
    expect(filterSlashItems("h2").map((item) => item.command)).toEqual(["h2"]);
    expect(filterSlashItems("co").map((item) => item.command)).toEqual(["solution", "code"]);
    expect(filterSlashItems("zzz")).toEqual([]);
  });
});

describe("problem statements", () => {
  it("keeps formatting and drops anything that could run", () => {
    const html = renderToStaticMarkup(
      <ProblemHtml
        html={
          '<p onclick="x()">Given <code>nums</code><script>x()</script></p><a href="javascript:x()">bad</a><img src="x" onerror="x()"><svg onload="x()"></svg>'
        }
      />,
    );
    expect(html).toBe(
      '<div class="prep-problem-html"><p>Given <code>nums</code></p><span>bad</span></div>',
    );
  });

  const parse = (html: string) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<ProblemHtml html={html} />);
    const fields = (label: string) =>
      Array.from(host.querySelectorAll(`section[aria-label="${label}"] dt`), (term) => [
        term.textContent,
        term.nextElementSibling?.innerHTML,
      ]);
    return { host, fields };
  };

  it("pulls examples and constraints out of the prose", () => {
    const { host, fields } = parse(TWO_SUM_HTML);
    expect(fields("Example 1")).toEqual([
      ["Input", "nums = [2,7], target = 9"],
      ["Output", "[0,1]"],
      ["Explanation", "10<sup>4</sup> fits."],
    ]);
    expect(fields("Example 2")).toHaveLength(2);
    expect(host.querySelector("section[aria-label='Constraints'] li")?.textContent).toBe("one");
    expect(host.textContent).toMatch(/^Given nums\..*Follow-up: Can you do better\?$/);
  });

  it("reads plain-text and block examples, and keeps pictures", () => {
    const { host, fields } = parse(
      '<div><p><strong>Example 1:</strong></p><img src="https://x.test/a.png"><pre><code>Input: a = 1\n\nOutput: 2</code></pre><p>A note.</p><p><strong>Example 2:</strong></p><div class="example-block"><p><strong>Input</strong>: <span>b</span></p><p><strong>Output:</strong> 3</p><p><strong>Explanation:</strong></p><p>Why <code>b</code>.</p></div></div>',
    );
    expect(fields("Example 1")).toEqual([
      ["Input", "a = 1"],
      ["Output", "2"],
    ]);
    expect(host.querySelector("section img")).toBeTruthy();
    expect(host.textContent).toContain("A note.");
    expect(fields("Example 2")).toEqual([
      ["Input", "<span>b</span>"],
      ["Output", "3"],
      ["Explanation", "<p>Why <code>b</code>.</p>"],
    ]);
  });

  it("shows the whole statement when an example has no fields to read", () => {
    const { host } = parse("<p>Intro</p><p><strong>Example 1:</strong></p><p>Just prose.</p>");
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toBe("IntroExample 1:Just prose.");
  });
});

describe("system design components", () => {
  // Stands in for Excalidraw's converter, which needs a canvas to measure text.
  let made = 0;
  const convert = ((parts: ExcalidrawElementSkeleton[]) =>
    parts.map((part) => ({
      ...part,
      id: `element-${made++}`,
      isDeleted: false,
    }))) as unknown as typeof convertToExcalidrawElements;

  it("offers all 13 components", () => {
    expect(SYSTEM_DESIGN_STENCILS.map((stencil) => stencil.label)).toEqual([
      "Client",
      "DNS",
      "CDN",
      "Load Balancer",
      "API Gateway",
      "Rate Limiter",
      "App Server",
      "Worker",
      "SQL DB",
      "NoSQL",
      "Cache",
      "Queue",
      "Object Store",
    ]);
  });

  it("stamps each copy as its own group, beside the last one", () => {
    const sql = SYSTEM_DESIGN_STENCILS.find((stencil) => stencil.id === "sql");
    if (!sql) throw new Error("The SQL stencil should exist");
    const center = { x: 500, y: 300 };
    const first = stampStencil(sql, convert, center, []);
    const second = stampStencil(sql, convert, center, first.elements);
    expect(first.elements[0]).toMatchObject({ x: 430, y: 250 });
    // The lid stays 16 above the body it belongs to.
    expect(first.elements[1]).toMatchObject({ x: 430, y: 234 });
    expect(second.elements[0]).toMatchObject({ x: 454, y: 274 });
    expect(first.elements.every((element) => element.groupIds[0] === first.groupId)).toBe(true);
    expect(second.groupId).not.toBe(first.groupId);
  });
});
