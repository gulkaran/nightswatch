import type { PrepDiagram, PrepPageSummary, PrepTrack } from "@nightswatch/shared";
import { createContext, useContext } from "react";

/** Live page data and actions that node views and slash commands reach through the editor. */
export interface PrepEditorContextValue {
  pageId: string;
  track: PrepTrack;
  childrenById: ReadonlyMap<string, PrepPageSummary>;
  diagramsById: ReadonlyMap<string, PrepDiagram>;
  createChildPage: () => Promise<PrepPageSummary>;
  createDiagram: () => Promise<PrepDiagram>;
  /** Diagrams made in this editor, which open ready to draw. */
  createdDiagramIds: ReadonlySet<string>;
  /** Stores a saved diagram so its preview updates without a refetch. */
  storeDiagram: (diagram: PrepDiagram) => void;
  deleteDiagram: (diagramId: string) => Promise<void>;
  openPage: (pageId: string) => void;
  reportError: (message: string) => void;
}

export const PrepEditorContext = createContext<PrepEditorContextValue | null>(null);

export function usePrepEditor(): PrepEditorContextValue {
  const context = useContext(PrepEditorContext);
  if (!context) throw new Error("usePrepEditor must be used inside PrepMarkdownEditor");
  return context;
}
