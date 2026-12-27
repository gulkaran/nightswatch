// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { applyPrepPatch } from "@/lib/prep-api";
import { byName, click, makeMissionControl, mountApp } from "@/test/mission-control";
import {
  PREP_NODE_TYPES,
  PREP_ROOT_PAGE_IDS,
  type PrepDiagram,
  type PrepDocNode,
  type PrepPageDetail,
  type PrepPageSummary,
  type PrepTrack,
  type PrepTrackIndexResponse,
} from "@nightswatch/shared";
import { Editor, type JSONContent } from "@tiptap/core";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filterSlashItems } from "./PrepSlashMenu";
import { ProblemHtml, statementToHtml } from "./ProblemHtml";
import { findUnlinkedPages } from "./UnlinkedPages";
import { PREVIEW_FONTS, embedPreviewFonts, sceneHasElements } from "./diagram-canvas";
import {
  applyRemoteDoc,
  insertPrepBlock,
  parsePrepDoc,
  prepBaseExtensions,
} from "./prep-extensions";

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
  let detail = makeDetail(twoSum, [text("My notes")], {
    ancestors: [{ id: root.page.id, title: "DSA", track: "dsa", isRoot: true }],
  });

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
    expect(row?.textContent).toMatch(/Two Sum.*Hash Map.*Google.*Easy.*Solved/);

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
  it("adds and removes tags, and saves each change", async () => {
    const { app, server } = await open("/prep/two-sum");
    const add = byName(app.main(), "input", "Add pattern");
    await type(add, "Two Pointers, hash map");
    await press(add, "Enter");
    await until(() =>
      expect(server.patches.at(-1)?.body).toEqual({ patterns: ["Hash Map", "Two Pointers"] }),
    );
    await click(byName(app.main(), "button", "Remove Google"));
    await until(() => expect(server.patches.at(-1)?.body).toEqual({ companies: [] }));
    const details = app.main().querySelector("[aria-label='Page details']");
    expect(details?.textContent).toContain("Two Pointers");
    expect(details?.textContent).not.toContain("Google");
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

  it("turns plain text into paragraphs and escapes comparisons", () => {
    expect(statementToHtml("1 < n\nnext\n\nlast")).toBe("<p>1 &lt; n<br>next</p><p>last</p>");
  });
});
