import { cn } from "@/lib/cn";
import { type ReactNode, createElement, useMemo } from "react";
import { safeWebUrl } from "./prep-meta";

const KEPT = new Set(
  "p br strong b em i u s code pre kbd ul ol li sup sub blockquote h1 h2 h3 h4 h5 h6 table thead tbody tr th td hr div span".split(
    " ",
  ),
);
const DROPPED = new Set(
  "script style iframe object embed template noscript svg math form input button textarea select link meta title".split(
    " ",
  ),
);
/** React rejects whitespace text directly inside these. */
const STRUCTURAL = new Set(["table", "thead", "tbody", "tr"]);
const VOID = new Set(["br", "hr"]);

function toReact(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    const parent = node.parentNode?.nodeName.toLowerCase() ?? "";
    return STRUCTURAL.has(parent) && !text.trim() ? null : text;
  }
  if (!(node instanceof Element)) return null;
  const tag = node.localName;
  if (DROPPED.has(tag)) return null;
  if (tag === "img") {
    const src = safeWebUrl(node.getAttribute("src"));
    return src ? (
      <img
        key={key}
        src={src}
        alt={node.getAttribute("alt") ?? ""}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
    ) : null;
  }
  const children = Array.from(node.childNodes, toReact);
  if (tag === "a") {
    const href = safeWebUrl(node.getAttribute("href"));
    if (href) {
      return (
        <a key={key} href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      );
    }
  }
  const kept = KEPT.has(tag) ? tag : "span";
  return VOID.has(kept) ? createElement(kept, { key }) : createElement(kept, { key }, ...children);
}

const FIELDS = ["input", "output", "explanation"] as const;
type Field = (typeof FIELDS)[number];

interface ProblemExample {
  label: string;
  /** Anything before the first field, such as a picture of the tree. */
  lead: ReactNode[];
  /** Rendered nodes and not strings, so exponents, code, and links keep their markup. */
  fields: { name: Field; content: ReactNode[] }[];
  /** Anything after the block that held the fields. */
  notes: ReactNode[];
  /** The fields come from a `<pre>`, so their line breaks matter. */
  preformatted: boolean;
}

interface ProblemSections {
  description: ReactNode[];
  examples: ProblemExample[];
  constraints: ReactNode[];
  /** What follows the constraints, such as a follow-up question. */
  followUp: ReactNode[];
}

const EXAMPLE_HEADING = /^example(\s*\d+)?\s*:?$/i;
const CONSTRAINTS_HEADING = /^constraints\s*:?$/i;
const FOLLOW_UP = /^follow[\s-]?up\b/i;
/** A field name on its own, as in `<strong>Input:</strong>`. */
const FIELD_NAME = /^(input|output|explanation)\s*:?$/i;
/** A field name at the start of a line of plain text. */
const FIELD_LINE = /(?:^|\n)[^\S\n]*(input|output|explanation)[^\S\n]*:/i;

const textOf = (node: Node) => (node.textContent ?? "").trim();
const isBlank = (node: Node) =>
  !textOf(node) &&
  !(node instanceof Element && (node.localName === "img" || node.querySelector("img")));
const toField = (name = "") => name.toLowerCase() as Field;

/** Cuts blank space from both ends, and returns nothing when only blank space is left. */
function trimNodes(nodes: readonly Node[]): Node[] {
  const kept = [...nodes];
  while (kept[0] && isBlank(kept[0])) kept.shift();
  for (let last = kept.at(-1); last && isBlank(last); last = kept.at(-1)) kept.pop();
  const trimEnd = (index: number, trim: (text: string) => string) => {
    const node = kept.at(index);
    if (node?.nodeType === Node.TEXT_NODE) {
      kept.splice(index, 1, new Text(trim(node.textContent ?? "")));
    }
  };
  trimEnd(0, (text) => text.trimStart());
  trimEnd(-1, (text) => text.trimEnd());
  return kept;
}

const render = (nodes: readonly Node[]) => trimNodes(nodes).map(toReact);

/** Reads one example, or returns null when it names neither an input nor an output. */
function parseExample(label: string, nodes: readonly Node[]): ProblemExample | null {
  const found: Record<Field | "lead" | "notes", Node[]> = {
    lead: [],
    input: [],
    output: [],
    explanation: [],
    notes: [],
  };
  let current: keyof typeof found = "lead";
  let preformatted = false;
  // Fields come in a fixed order, so a later "Input:" is part of the text around it.
  const accepts = (name: Field) =>
    current !== "notes" &&
    (current === "lead" || FIELDS.indexOf(name) > FIELDS.indexOf(current as Field));

  const readText = (text: string) => {
    const match = FIELD_LINE.exec(text);
    const name = toField(match?.[1]);
    if (!match || !accepts(name)) {
      // A label like `<strong>Input</strong>:` leaves its colon behind.
      const startsField = current !== "lead" && found[current].length === 0;
      found[current].push(new Text(startsField ? text.replace(/^\s*:/, "") : text));
      return;
    }
    found[current].push(new Text(text.slice(0, match.index)));
    current = name;
    readText(text.slice(match.index + match[0].length));
  };

  const read = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      readText(node.textContent ?? "");
      return;
    }
    if (!(node instanceof Element) || DROPPED.has(node.localName)) return;
    const name = FIELD_NAME.exec(textOf(node))?.[1];
    if (name && accepts(toField(name))) {
      current = toField(name);
      return;
    }
    const holdsField =
      FIELD_LINE.test(node.textContent ?? "") ||
      Array.from(node.querySelectorAll("strong, b")).some((child) =>
        FIELD_NAME.test(textOf(child)),
      );
    if (!holdsField) {
      found[current].push(node);
      return;
    }
    node.childNodes.forEach(read);
    if (node.localName === "pre") {
      preformatted = true;
      current = "notes";
    }
  };

  nodes.forEach(read);
  const fields = FIELDS.map((name) => ({ name, content: render(found[name]) })).filter(
    ({ content }) => content.length > 0,
  );
  if (!fields.some(({ name }) => name !== "explanation")) return null;
  return { label, lead: render(found.lead), fields, notes: render(found.notes), preformatted };
}

/** Splits a statement at its headings, or returns null when it has none this can read. */
function parseSections(nodes: readonly Node[]): ProblemSections | null {
  const description: Node[] = [];
  const constraints: Node[] = [];
  const followUp: Node[] = [];
  const examples: { label: string; nodes: Node[] }[] = [];
  let current = description;
  for (const node of nodes) {
    const text = textOf(node).replace(/\s+/g, " ");
    if (EXAMPLE_HEADING.test(text)) {
      current = [];
      examples.push({ label: text.replace(/\s*:$/, ""), nodes: current });
    } else if (CONSTRAINTS_HEADING.test(text)) {
      current = constraints;
    } else {
      if (FOLLOW_UP.test(text)) current = followUp;
      current.push(node);
    }
  }
  const parsed = examples.map((example) => parseExample(example.label, example.nodes));
  if (parsed.length === 0 && constraints.length === 0) return null;
  if (!parsed.every((example) => example !== null)) return null;
  return {
    description: render(description),
    examples: parsed,
    constraints: render(constraints),
    followUp: render(followUp),
  };
}

const FIELD_LABELS: Record<Field, string> = {
  input: "Input",
  output: "Output",
  explanation: "Explanation",
};

function ExampleCard({ example }: { example: ProblemExample }) {
  const { label, lead, fields, notes, preformatted } = example;
  return (
    <section
      aria-label={label}
      className="rounded-md border border-border bg-muted/40 px-3 py-2.5 leading-relaxed"
    >
      <div className="mb-1.5 text-xs font-semibold">{label}</div>
      {lead.length > 0 ? <div className="mb-2">{lead}</div> : null}
      <dl className="grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[5.5rem_minmax(0,1fr)]">
        {fields.map(({ name, content }) => (
          <div key={name} className="contents">
            <dt className="font-medium text-muted-foreground">{FIELD_LABELS[name]}</dt>
            <dd
              className={cn(
                "min-w-0 wrap-anywhere",
                (preformatted || name !== "explanation") && "font-mono",
                preformatted && "whitespace-pre-wrap",
              )}
            >
              {content}
            </dd>
          </div>
        ))}
      </dl>
      {notes.length > 0 ? <div className="mt-2">{notes}</div> : null}
    </section>
  );
}

/**
 * Renders a captured problem statement. The HTML comes from other sites, so it is rebuilt from
 * an allowlist of tags with every attribute dropped instead of being injected.
 */
export function ProblemHtml({ html }: { html: string }) {
  const { sections, prose } = useMemo(() => {
    let root: Element = new DOMParser().parseFromString(html, "text/html").body;
    // Some captures wrap the whole statement in containers.
    while (
      textOf(root) &&
      root.childNodes.length === 1 &&
      root.firstElementChild?.localName === "div"
    ) {
      root = root.firstElementChild;
    }
    const nodes = Array.from(root.childNodes);
    const parsed = parseSections(nodes);
    return { sections: parsed, prose: parsed ? [] : nodes.map(toReact) };
  }, [html]);

  if (!sections) return <div className="prep-problem-html">{prose}</div>;
  const { description, examples, constraints, followUp } = sections;
  return (
    <div className="prep-problem-html space-y-3">
      {description.length > 0 ? <div>{description}</div> : null}
      {examples.map((example, index) => (
        <ExampleCard key={`${index}:${example.label}`} example={example} />
      ))}
      {constraints.length > 0 ? (
        <section aria-label="Constraints">
          <div className="text-xs font-semibold">Constraints</div>
          {constraints}
        </section>
      ) : null}
      {followUp.length > 0 ? <div>{followUp}</div> : null}
    </div>
  );
}
