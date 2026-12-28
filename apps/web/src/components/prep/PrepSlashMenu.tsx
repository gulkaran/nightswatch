import { cn } from "@/lib/cn";
import { PREP_NODE_TYPES } from "@nightswatch/shared";
import { type Editor, Extension, type Range } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import { Suggestion, type SuggestionKeyDownProps } from "@tiptap/suggestion";
import {
  Code,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Lightbulb,
  List,
  ListChecks,
  type LucideIcon,
  Minus,
  Network,
  Puzzle,
  SquareTerminal,
} from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { PrepEditorContextValue } from "./PrepEditorContext";
import { insertPrepBlock } from "./prep-extensions";

interface SlashContext {
  editor: Editor;
  range: Range;
  prep: PrepEditorContextValue;
}

export interface SlashItem {
  title: string;
  command: string;
  keywords: string;
  icon: LucideIcon;
  run: (context: SlashContext) => void;
}

/** Clears the typed command, waits for the server, then inserts where the command was. */
async function insertCreated<T>(
  { editor, range, prep }: SlashContext,
  create: () => Promise<T>,
  toNode: (created: T) => { type: string; attrs: Record<string, unknown> },
): Promise<T | null> {
  editor.chain().focus().deleteRange(range).run();
  let pos = range.from;
  const follow = ({
    transaction,
  }: { transaction: { mapping: { map: (at: number) => number } } }) => {
    pos = transaction.mapping.map(pos);
  };
  editor.on("transaction", follow);
  try {
    const created = await create();
    if (editor.isDestroyed) return null;
    insertPrepBlock(editor, pos, toNode(created));
    return created;
  } catch (cause) {
    prep.reportError(cause instanceof Error ? cause.message : "Request failed");
    return null;
  } finally {
    editor.off("transaction", follow);
  }
}

function insertStatic(node: Parameters<typeof insertPrepBlock>[2]): SlashItem["run"] {
  return ({ editor, range }) => {
    editor.chain().focus().deleteRange(range).run();
    insertPrepBlock(editor, range.from, node);
  };
}

function setHeading(level: 1 | 2 | 3): SlashItem["run"] {
  return ({ editor, range }) =>
    void editor.chain().focus().deleteRange(range).setNode("heading", { level }).run();
}

export const SLASH_ITEMS: readonly SlashItem[] = [
  {
    title: "Page",
    command: "page",
    keywords: "subpage child document",
    icon: FileText,
    run: async (context) => {
      const page = await insertCreated(
        context,
        () => context.prep.createChildPage(),
        ({ id }) => ({ type: PREP_NODE_TYPES.childPage, attrs: { pageId: id } }),
      );
      if (page) context.prep.openPage(page.id);
    },
  },
  {
    title: "Diagram",
    command: "diagram",
    keywords: "excalidraw whiteboard architecture draw",
    icon: Network,
    run: (context) =>
      void insertCreated(
        context,
        () => context.prep.createDiagram(),
        ({ id, title }) => ({ type: PREP_NODE_TYPES.diagram, attrs: { diagramId: id, title } }),
      ),
  },
  {
    title: "Problem Statement",
    command: "problem",
    keywords: "leetcode neetcode question",
    icon: Puzzle,
    run: insertStatic({ type: PREP_NODE_TYPES.problemCard }),
  },
  {
    title: "Solution Code",
    command: "solution",
    keywords: "complexity answer",
    icon: SquareTerminal,
    run: insertStatic({ type: PREP_NODE_TYPES.solutionBlock }),
  },
  {
    title: "Intuition Callout",
    command: "callout",
    keywords: "note warning insight tip",
    icon: Lightbulb,
    run: insertStatic({ type: PREP_NODE_TYPES.callout, content: [{ type: "paragraph" }] }),
  },
  { title: "Heading 1", command: "h1", keywords: "title", icon: Heading1, run: setHeading(1) },
  { title: "Heading 2", command: "h2", keywords: "section", icon: Heading2, run: setHeading(2) },
  { title: "Heading 3", command: "h3", keywords: "subsection", icon: Heading3, run: setHeading(3) },
  {
    title: "Bullet List",
    command: "bullet",
    keywords: "unordered",
    icon: List,
    run: ({ editor, range }) =>
      void editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    title: "Checklist",
    command: "checklist",
    keywords: "todo task",
    icon: ListChecks,
    run: ({ editor, range }) =>
      void editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    title: "Code Block",
    command: "code",
    keywords: "snippet",
    icon: Code,
    run: ({ editor, range }) =>
      void editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    title: "Divider",
    command: "divider",
    keywords: "horizontal rule line",
    icon: Minus,
    run: ({ editor, range }) =>
      void editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
];

/** Matches the start of any word, with matches in the name ahead of matches in the keywords. */
export function filterSlashItems(query: string): SlashItem[] {
  const needle = query.toLowerCase();
  const startsWord = (text: string) =>
    text
      .toLowerCase()
      .split(" ")
      .some((word) => word.startsWith(needle));
  const named = SLASH_ITEMS.filter((item) => startsWord(`${item.command} ${item.title}`));
  const related = SLASH_ITEMS.filter((item) => !named.includes(item) && startsWord(item.keywords));
  return [...named, ...related];
}

interface SlashMenuHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

interface SlashMenuProps {
  items: SlashItem[];
  command: (item: SlashItem) => void;
  ref?: Ref<SlashMenuHandle>;
}

export function PrepSlashMenu({ items, command, ref }: SlashMenuProps) {
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const index = Math.min(active, items.length - 1);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new query starts from the top match.
  useEffect(() => setActive(0), [items]);
  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView?.({ block: "nearest" });
  }, [index]);

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      const selected = items[index];
      if (!selected) return false;
      if (event.key === "ArrowDown") setActive((index + 1) % items.length);
      else if (event.key === "ArrowUp") setActive((index - 1 + items.length) % items.length);
      else if (event.key === "Enter" || event.key === "Tab") command(selected);
      else return false;
      return true;
    },
  }));

  if (items.length === 0) return null;
  return (
    <div
      ref={listRef}
      role="menu"
      aria-label="Insert block"
      className="dropdown-glass max-h-80 w-64 overflow-y-auto rounded-lg p-1 text-popover-foreground shadow-lg"
    >
      {items.map((item, itemIndex) => (
        <button
          key={item.command}
          type="button"
          role="menuitem"
          data-active={itemIndex === index || undefined}
          tabIndex={-1}
          onMouseMove={() => setActive(itemIndex)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => command(item)}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px]",
            "data-active:bg-foreground/[0.07]",
          )}
        >
          <item.icon className="size-4 shrink-0 text-icon-muted" aria-hidden="true" />
          {item.title}
          <span className="ml-auto font-mono text-2xs text-muted-foreground">/{item.command}</span>
        </button>
      ))}
    </div>
  );
}

/** Opens the block menu when `/` starts a line or follows whitespace. */
export function createSlashCommands(getPrep: () => PrepEditorContextValue) {
  return Extension.create({
    name: "prepSlashCommands",
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem, SlashItem>({
          editor: this.editor,
          char: "/",
          allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
          items: ({ query }) => filterSlashItems(query),
          command: ({ editor, range, props }) => props.run({ editor, range, prep: getPrep() }),
          render: () => {
            let menu: ReactRenderer<SlashMenuHandle, SlashMenuProps> | null = null;
            let unmount: (() => void) | null = null;
            return {
              onStart: ({ items, command, editor, mount }) => {
                menu = new ReactRenderer(PrepSlashMenu, {
                  editor,
                  props: { items, command },
                  className: "z-50",
                });
                unmount = mount(menu.element);
              },
              onUpdate: ({ items, command }) => menu?.updateProps({ items, command }),
              // Escape is handled by the plugin, which dismisses the menu for this slash.
              onKeyDown: ({ event }: SuggestionKeyDownProps) =>
                menu?.ref?.onKeyDown(event) ?? false,
              onExit: () => {
                unmount?.();
                menu?.destroy();
                menu = null;
              },
            };
          },
        }),
      ];
    },
  });
}
