import { PREP_NODE_TYPES, type PrepDocJson, createEmptyPrepDoc } from "@nightswatch/shared";
import {
  type Attribute,
  type Editor,
  Extension,
  InputRule,
  type JSONContent,
  Node,
  type NodeViewRenderer,
  getSchema,
  mergeAttributes,
} from "@tiptap/core";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { Placeholder } from "@tiptap/extension-placeholder";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { type ReactNodeViewProps, ReactNodeViewRenderer } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import type { ComponentType } from "react";
import { PrepCalloutNode } from "./PrepCalloutNode";
import { PrepChildPageNode } from "./PrepChildPageNode";
import { PrepDiagramNode } from "./PrepDiagramNode";
import { PrepProblemCardNode } from "./PrepProblemCardNode";
import { PrepSolutionBlockNode } from "./PrepSolutionBlockNode";
import { lowlight } from "./prep-lowlight";

/** JSON in a data attribute, so numbers, booleans, and null survive copy and paste. */
function jsonAttributes(defaults: Record<string, unknown>): Record<string, Attribute> {
  return Object.fromEntries(
    Object.entries(defaults).map(([name, fallback]) => {
      const dataName = `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      return [
        name,
        {
          default: fallback,
          parseHTML: (element: HTMLElement) => {
            try {
              return JSON.parse(element.getAttribute(dataName) ?? "");
            } catch {
              return fallback;
            }
          },
          renderHTML: (attributes: Record<string, unknown>) => ({
            [dataName]: JSON.stringify(attributes[name]),
          }),
        },
      ];
    }),
  );
}

function prepBlock(options: {
  name: string;
  attributes: Record<string, unknown>;
  view: () => NodeViewRenderer;
  content?: string;
  draggable?: boolean;
}) {
  const { name, attributes, view, content, draggable = false } = options;
  return Node.create({
    name,
    group: "block",
    content,
    atom: content === undefined,
    defining: content !== undefined,
    draggable,
    addAttributes: () => jsonAttributes(attributes),
    parseHTML: () => [{ tag: `div[data-prep-node="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => {
      const attrs = mergeAttributes(HTMLAttributes, { "data-prep-node": name });
      return content === undefined ? ["div", attrs] : ["div", attrs, 0];
    },
    addNodeView: view,
  });
}

/**
 * A block that handles its own pointer, keyboard, clipboard, and text selection. ProseMirror would
 * otherwise turn a selection made inside it into a selection of the whole block, so its text could
 * not be copied and the next key typed would replace it.
 */
function selfContained(component: ComponentType<ReactNodeViewProps>): NodeViewRenderer {
  const createView = ReactNodeViewRenderer(component, { stopEvent: () => true });
  return (props) => {
    const view = createView(props);
    // Tiptap reads its own `ignoreMutation` option only for blocks with editable content.
    view.ignoreMutation = () => true;
    return view;
  };
}

export const prepNodes = [
  prepBlock({
    name: PREP_NODE_TYPES.childPage,
    attributes: { pageId: null },
    view: () => ReactNodeViewRenderer(PrepChildPageNode),
    draggable: true,
  }),
  prepBlock({
    name: PREP_NODE_TYPES.problemCard,
    attributes: {
      title: "",
      source: "custom",
      url: null,
      leetcodeNumber: null,
      difficulty: null,
      problemHtml: "",
      videoUrl: null,
      collapsed: false,
    },
    view: () => selfContained(PrepProblemCardNode),
  }),
  prepBlock({
    name: PREP_NODE_TYPES.solutionBlock,
    attributes: {
      language: "python",
      timeComplexity: "",
      spaceComplexity: "",
      runtime: "",
      memory: "",
      code: "",
    },
    view: () => selfContained(PrepSolutionBlockNode),
  }),
  prepBlock({
    name: PREP_NODE_TYPES.callout,
    attributes: { tone: "intuition" },
    view: () => ReactNodeViewRenderer(PrepCalloutNode),
    content: "block+",
  }),
  prepBlock({
    name: PREP_NODE_TYPES.diagram,
    attributes: { diagramId: null, title: "" },
    view: () => selfContained(PrepDiagramNode),
  }),
];

/** `- ` has already made a bullet by the time `[ ] ` is typed, so turn that bullet into a task. */
const TaskFromBullet = Extension.create({
  name: "prepTaskFromBullet",
  priority: 1000,
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          if (state.doc.resolve(range.from).node(-1)?.type.name !== "listItem") return null;
          chain()
            .deleteRange(range)
            .toggleTaskList()
            .updateAttributes("taskItem", { checked: match[1]?.toLowerCase() === "x" })
            .run();
        },
      }),
    ];
  },
});

export const prepBaseExtensions = [
  StarterKit.configure({
    codeBlock: false,
    heading: { levels: [1, 2, 3] },
    // Its click handler calls `window.open` for any link in the editor, page rows included.
    link: { openOnClick: false },
  }),
  CodeBlockLowlight.configure({ lowlight, enableTabIndentation: true, tabSize: 2 }),
  TaskList,
  TaskFromBullet,
  TaskItem.configure({ nested: true }),
  Placeholder.configure({
    placeholder: ({ node }) =>
      node.type.name === "heading"
        ? `Heading ${node.attrs.level}`
        : node.type.name === "codeBlock"
          ? ""
          : "Write, or type / for commands",
  }),
  ...prepNodes,
];

/**
 * Inserts a block at `pos`. An empty top-level paragraph is replaced; anywhere else the block
 * lands after the top-level block holding `pos`, since lists and quotes cannot hold every node.
 * The cursor moves inside a block with content, or to a paragraph below an atom.
 */
export function insertPrepBlock(editor: Editor, pos: number, json: JSONContent): void {
  const { state, view } = editor;
  const node = state.schema.nodeFromJSON(json);
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
  const inEmptyParagraph =
    $pos.depth === 1 && $pos.parent.type.name === "paragraph" && $pos.parent.content.size === 0;
  const from = $pos.depth === 0 ? $pos.pos : inEmptyParagraph ? $pos.before(1) : $pos.after(1);
  const to = inEmptyParagraph ? $pos.after(1) : from;

  const tr = state.tr.replaceWith(from, to, node);
  const end = from + node.nodeSize;
  if (!tr.doc.nodeAt(end)?.isTextblock) {
    tr.insert(end, state.schema.node("paragraph"));
  }
  tr.setSelection(Selection.near(tr.doc.resolve(node.isAtom ? end + 1 : from + 1)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

const prepSchema = getSchema(prepBaseExtensions);

/** Returns null for a document this editor cannot hold without losing content. */
export function parsePrepDoc(
  doc: PrepDocJson,
  schema: Schema = prepSchema,
): ProseMirrorNode | null {
  try {
    const parsed = schema.nodeFromJSON(doc.content.length > 0 ? doc : createEmptyPrepDoc());
    parsed.check();
    return parsed;
  } catch {
    return null;
  }
}

/** Replaces only the part of the document that changed, so the cursor and open views survive. */
export function applyRemoteDoc(editor: Editor, next: ProseMirrorNode): void {
  const current = editor.state.doc;
  const start = current.content.findDiffStart(next.content);
  const end = current.content.findDiffEnd(next.content);
  if (start === null || end === null) return;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const tr = editor.state.tr
    .replace(start, end.a + overlap, next.slice(start, end.b + overlap))
    .setMeta("addToHistory", false)
    .setMeta("preventUpdate", true);
  editor.view.dispatch(tr);
}
