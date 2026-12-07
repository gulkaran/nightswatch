import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { KnowledgeDoc } from "@nightswatch/shared";
import { FileText, Plus, Trash2, Upload } from "lucide-react";
import { type ChangeEvent, type DragEvent, useRef, useState } from "react";

export interface SupportingDocsStepProps {
  docs: readonly KnowledgeDoc[];
  isUploading: boolean;
  deletingId: string | null;
  error: string | null;
  onUploadFiles: (files: readonly File[]) => void;
  onAddNote: (input: { title: string; content: string }) => void;
  onDeleteDoc: (id: string) => void;
}

export function SupportingDocsStep({
  docs,
  isUploading,
  deletingId,
  error,
  onUploadFiles,
  onAddNote,
  onDeleteDoc,
}: SupportingDocsStepProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (files.length === 0) {
      return;
    }
    onUploadFiles(files);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) {
      return;
    }
    onUploadFiles(files);
  };

  const handleAddNote = () => {
    const trimmedTitle = noteTitle.trim();
    const trimmedContent = noteContent.trim();
    if (trimmedTitle.length === 0 || trimmedContent.length === 0) {
      return;
    }
    onAddNote({ title: trimmedTitle, content: trimmedContent });
    setNoteTitle("");
    setNoteContent("");
    setShowNoteForm(false);
  };

  return (
    <div className="space-y-4 rounded-xl context-glass p-6">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.tex,.txt,.md,application/pdf,text/plain"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload supporting documents"
      />

      {!showNoteForm ? (
        <button
          type="button"
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            "flex w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-11 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            dragging
              ? "border-primary bg-accent"
              : "border-border bg-secondary/30 hover:border-input hover:bg-secondary/60",
          )}
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-foreground">
            <Upload className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-base font-medium text-foreground">
              {isUploading ? "Uploading..." : "Drop supporting documents here or browse"}
            </p>
            <p className="text-sm text-muted-foreground">
              PDF, DOCX, .md, .txt, or .tex · Multiple files supported
            </p>
          </div>
        </button>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="onboard-note-title"
              className="block text-sm font-medium text-foreground"
            >
              Title
            </label>
            <Input
              id="onboard-note-title"
              variant="glass"
              size="lg"
              value={noteTitle}
              onChange={(event) => setNoteTitle(event.target.value)}
              placeholder="e.g., Distributed Systems Migration Write-up"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="onboard-note-content"
              className="block text-sm font-medium text-foreground"
            >
              Content
            </label>
            <textarea
              id="onboard-note-content"
              rows={4}
              value={noteContent}
              onChange={(event) => setNoteContent(event.target.value)}
              placeholder="Paste project details, metrics, or stories..."
              className="w-full rounded-md border border-border bg-secondary/40 px-3 py-2.5 text-base text-foreground placeholder:text-placeholder focus:border-ring focus:bg-muted focus:outline-none focus:ring-1 focus:ring-ring/40"
            />
          </div>
          <div className="flex justify-end">
            <Button
              size="default"
              disabled={
                isUploading || noteTitle.trim().length === 0 || noteContent.trim().length === 0
              }
              onClick={handleAddNote}
            >
              Save note
            </Button>
          </div>
        </div>
      )}

      {docs.length > 0 ? (
        <ul className="max-h-40 divide-y divide-border overflow-y-auto rounded-xl border border-border">
          {docs.map((doc) => (
            <li
              key={doc.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
            >
              <div className="flex min-w-0 items-center gap-3">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-medium text-foreground">
                    {doc.title}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {doc.content.length.toLocaleString()} characters
                  </div>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${doc.title}`}
                disabled={deletingId === doc.id}
                onClick={() => onDeleteDoc(doc.id)}
              >
                <Trash2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex justify-center">
        <Button variant="ghost" size="sm" onClick={() => setShowNoteForm((prev) => !prev)}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {showNoteForm ? "Upload files instead" : "Or add a text note"}
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-center text-sm text-error-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}
