import { useCallback, useEffect, useRef, useState } from "react";

export function useAutosave<T>(save: (value: T) => Promise<unknown>, open: boolean) {
  const [draft, setDraft] = useState<T>();
  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<(() => Promise<void>) | undefined>(undefined);
  const writing = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (pending.current) {
      writing.current = pending.current();
      pending.current = undefined;
    }
    return writing.current;
  }, []);

  const edit = (value: T) => {
    const version = ++revision.current;
    setDraft(value);
    setFailed(false);
    pending.current = async () => {
      try {
        await save(value);
        setDraft((latest) => (latest === value ? undefined : latest));
      } catch (error) {
        if (revision.current === version) setFailed(true);
        throw error;
      }
    };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush().catch(() => {}), 550);
  };

  useEffect(() => {
    const persist = () => void flush().catch(() => {});
    if (!open) return;
    window.addEventListener("pagehide", persist);
    return () => {
      window.removeEventListener("pagehide", persist);
      persist();
    };
  }, [flush, open]);

  return {
    draft,
    edit,
    flush,
    failed,
    retry: () => {
      if (draft) edit(draft);
    },
  };
}
