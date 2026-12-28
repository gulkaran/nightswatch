import { useState } from "react";

/**
 * Local text for a field whose stored value updates outside React's own render, such as an
 * editor attribute. The draft keeps the caret in place and follows the stored value when that
 * changes on its own.
 */
export function useSyncedDraft(value: string) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setDraft(value);
  }
  return [draft, setDraft] as const;
}
