import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import type { ButtonHTMLAttributes, HTMLAttributes } from "react";

export type AttachmentFileKind =
  | "pdf"
  | "word"
  | "sheet"
  | "slides"
  | "tex"
  | "markdown"
  | "json"
  | "text";

interface FileBadgeSpec {
  label: string;
  bgClass: string;
  textClass: string;
}

const FILE_BADGE_SPECS: Record<AttachmentFileKind, FileBadgeSpec> = {
  pdf: {
    label: "PDF",
    bgClass: "bg-[#dc2626]",
    textClass: "text-white text-[9px] font-bold tracking-tight",
  },
  word: {
    label: "W",
    bgClass: "bg-[#2563eb]",
    textClass: "text-white text-[13px] font-bold",
  },
  sheet: {
    label: "X",
    bgClass: "bg-[#16a34a]",
    textClass: "text-white text-[13px] font-bold",
  },
  slides: {
    label: "P",
    bgClass: "bg-[#ea580c]",
    textClass: "text-white text-[13px] font-bold",
  },
  tex: {
    label: "TeX",
    bgClass: "bg-[#0d9488]",
    textClass: "text-white text-[9px] font-bold tracking-tight",
  },
  markdown: {
    label: "MD",
    bgClass: "bg-[#7c3aed]",
    textClass: "text-white text-[10px] font-bold tracking-tight",
  },
  json: {
    label: "{}",
    bgClass: "bg-[#d97706]",
    textClass: "text-white text-[11px] font-bold font-mono",
  },
  text: {
    label: "TXT",
    bgClass: "bg-zinc-600 dark:bg-zinc-500",
    textClass: "text-white text-[9px] font-bold tracking-tight",
  },
};

export function inferAttachmentFileKind(filename: string): AttachmentFileKind {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".pdf")) {
    return "pdf";
  }
  if (lower.endsWith(".docx") || lower.endsWith(".doc") || lower.endsWith(".rtf")) {
    return "word";
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".csv")) {
    return "sheet";
  }
  if (lower.endsWith(".pptx") || lower.endsWith(".ppt")) {
    return "slides";
  }
  if (lower.endsWith(".tex") || lower.endsWith(".latex")) {
    return "tex";
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    return "markdown";
  }
  if (lower.endsWith(".json")) {
    return "json";
  }
  return "text";
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : Number(kb.toFixed(1))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${Number(mb.toFixed(1))} MB`;
}

export function Attachment({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="attachment"
      className={cn(
        "group/attachment attachment-chip-enter context-glass relative inline-flex max-w-full items-center gap-3 rounded-2xl p-2 pr-3.5 text-left transition-[border-color,box-shadow] duration-150 hover:border-input has-[[data-slot=attachment-remove]]:pr-10",
        className,
      )}
      {...props}
    />
  );
}

export interface AttachmentIconProps extends HTMLAttributes<HTMLDivElement> {
  filename: string;
  kind?: AttachmentFileKind;
}

export function AttachmentIcon({ filename, kind, className, ...props }: AttachmentIconProps) {
  const resolvedKind = kind ?? inferAttachmentFileKind(filename);
  const spec = FILE_BADGE_SPECS[resolvedKind];

  return (
    <div
      data-slot="attachment-icon"
      aria-hidden="true"
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-secondary/80 dark:bg-white/[0.04]",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "flex h-6 w-6 items-center justify-center rounded-[5px] shadow-xs select-none",
          spec.bgClass,
          spec.textClass,
        )}
      >
        {spec.label}
      </span>
    </div>
  );
}

export function AttachmentInfo({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="attachment-info"
      className={cn("min-w-0 flex-1 space-y-0.5", className)}
      {...props}
    />
  );
}

export function AttachmentName({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="attachment-name"
      className={cn("truncate text-sm font-medium leading-tight text-foreground", className)}
      {...props}
    />
  );
}

export function AttachmentMeta({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="attachment-meta"
      className={cn("truncate text-xs leading-tight text-muted-foreground", className)}
      {...props}
    />
  );
}

export function AttachmentRemove({
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      data-slot="attachment-remove"
      type={type}
      className={cn(
        "absolute top-1.5 right-1.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary/90 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 dark:bg-black/45 dark:text-neutral-300 dark:hover:bg-black/70 dark:hover:text-white",
        className,
      )}
      {...props}
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}
