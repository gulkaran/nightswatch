import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { type KeyboardEvent, type ReactNode, useMemo } from "react";
import { lowlight } from "./prep-lowlight";
import { SELECTED_BLOCK_CLASS } from "./prep-meta";
import { useSyncedDraft } from "./useSyncedDraft";

const LANGUAGES = {
  python: "Python",
  typescript: "TypeScript",
  javascript: "JavaScript",
  go: "Go",
  cpp: "C++",
  java: "Java",
  rust: "Rust",
};
const INDENT = "  ";

type Root = ReturnType<typeof lowlight.highlight>;

function renderHighlight(node: Root | Root["children"][number], key = 0): ReactNode {
  if (node.type === "text") return node.value;
  if (node.type !== "element" && node.type !== "root") return null;
  const children = node.children.map((child, index) => renderHighlight(child, index));
  if (node.type === "root") return children;
  const { className } = node.properties;
  return (
    <span key={key} className={Array.isArray(className) ? className.join(" ") : undefined}>
      {children}
    </span>
  );
}

function ComplexityInput({
  label,
  placeholder,
  value,
  onCommit,
}: { label: string; placeholder: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useSyncedDraft(value);
  return (
    <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
      {label}
      <Input
        variant="subtle"
        size="sm"
        className="w-24"
        aria-label={`${label} complexity`}
        placeholder={placeholder}
        maxLength={64}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          onCommit(event.target.value);
        }}
      />
    </div>
  );
}

export function PrepSolutionBlockNode({ node, selected, updateAttributes }: NodeViewProps) {
  const text = (name: string) => String(node.attrs[name] ?? "");
  const language = text("language") || "python";
  const [code, setCode] = useSyncedDraft(text("code"));
  const highlighted = useMemo(
    () =>
      lowlight.registered(language) ? renderHighlight(lowlight.highlight(language, code)) : code,
    [language, code],
  );
  const stats = [text("runtime"), text("memory")].filter(Boolean).join(" · ");

  const edit = (next: string) => {
    setCode(next);
    updateAttributes({ code: next });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Tab" || event.shiftKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const area = event.currentTarget;
    area.setRangeText(INDENT, area.selectionStart, area.selectionEnd, "end");
    edit(area.value);
  };

  return (
    <NodeViewWrapper
      className={cn(
        "my-3 overflow-hidden rounded-lg border border-border bg-card",
        selected && SELECTED_BLOCK_CLASS,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-2 py-1.5">
        <Select value={language} onValueChange={(value) => updateAttributes({ language: value })}>
          <SelectTrigger variant="ghost" size="sm" aria-label="Solution language">
            <SelectValue placeholder={language} />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(LANGUAGES).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
            {language in LANGUAGES ? null : <SelectItem value={language}>{language}</SelectItem>}
          </SelectContent>
        </Select>
        <ComplexityInput
          label="Time"
          placeholder="O(n)"
          value={text("timeComplexity")}
          onCommit={(value) => updateAttributes({ timeComplexity: value })}
        />
        <ComplexityInput
          label="Space"
          placeholder="O(1)"
          value={text("spaceComplexity")}
          onCommit={(value) => updateAttributes({ spaceComplexity: value })}
        />
        <span className="ml-auto flex items-center gap-2">
          {stats ? <Badge variant="matched">{stats}</Badge> : null}
          <CopyButton value={code} label="Copy solution" />
        </span>
      </div>
      {/* The highlighted copy sizes the grid cell; the transparent textarea on top takes input. */}
      <div className="overflow-x-auto">
        <div className="grid min-w-full w-max font-mono text-xs leading-relaxed">
          <pre
            aria-hidden="true"
            className="pointer-events-none col-start-1 row-start-1 min-h-20 whitespace-pre px-3.5 py-3"
          >
            {highlighted}
            {"\n"}
          </pre>
          <textarea
            aria-label="Solution code"
            value={code}
            onChange={(event) => edit(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Paste or write your solution"
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="col-start-1 row-start-1 size-full resize-none overflow-hidden whitespace-pre bg-transparent px-3.5 py-3 text-transparent caret-foreground outline-none placeholder:text-placeholder"
          />
        </div>
      </div>
    </NodeViewWrapper>
  );
}
