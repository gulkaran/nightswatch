import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { NodeViewContent, type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { Lightbulb, type LucideIcon, StickyNote, TriangleAlert } from "lucide-react";

const TONES = {
  intuition: { label: "Intuition", icon: Lightbulb, className: "border-info/30 bg-info-surface" },
  warning: {
    label: "Warning",
    icon: TriangleAlert,
    className: "border-warning/30 bg-warning-surface",
  },
  note: { label: "Note", icon: StickyNote, className: "border-border bg-muted" },
} satisfies Record<string, { label: string; icon: LucideIcon; className: string }>;

type Tone = keyof typeof TONES;
const TONE_ORDER = Object.keys(TONES) as Tone[];

export function PrepCalloutNode({ node, updateAttributes }: NodeViewProps) {
  const tone: Tone = TONE_ORDER.find((id) => id === node.attrs.tone) ?? "note";
  const { label, icon: Icon, className } = TONES[tone];
  const next = TONE_ORDER[(TONE_ORDER.indexOf(tone) + 1) % TONE_ORDER.length] ?? "note";
  const switchLabel = `${label} callout. Switch to ${TONES[next].label.toLowerCase()}`;

  return (
    <NodeViewWrapper
      className={cn("my-3 flex items-start gap-1.5 rounded-lg border px-2 py-1.5", className)}
      data-tone={tone}
    >
      <span contentEditable={false}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={switchLabel}
          title={switchLabel}
          onClick={() => updateAttributes({ tone: next })}
        >
          <Icon aria-hidden="true" />
        </Button>
      </span>
      <NodeViewContent className="min-w-0 flex-1" />
    </NodeViewWrapper>
  );
}
