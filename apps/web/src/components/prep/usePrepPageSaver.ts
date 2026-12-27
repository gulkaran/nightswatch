import {
  applyPrepPatch,
  markPrepListsStale,
  updateCachedPrepPage,
  updatePrepPage,
} from "@/lib/prep-api";
import type { UpdatePrepPageRequest } from "@nightswatch/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const AUTOSAVE_DELAY_MS = 700;
/** Browsers refuse `keepalive` requests with larger bodies. */
const KEEPALIVE_LIMIT = 60_000;

type Patch = UpdatePrepPageRequest;

export type PrepSaveStatus = "idle" | "saving" | "saved" | "failed";

export interface PrepPageSaver {
  status: PrepSaveStatus;
  error: string | null;
  /** Edits the server has not confirmed yet, without the document the editor already holds. */
  unsavedFields: Patch;
  save: (patch: Patch, options?: { immediate?: boolean }) => void;
  /** Writes everything queued. Resolves to false when the write failed. */
  flush: () => Promise<boolean>;
  /** Drops queued edits, for a page that is about to be deleted. */
  discard: () => void;
  hasUnsavedDoc: () => boolean;
}

function mergePatches(older: Patch | null, newer: Patch | null): Patch {
  const merged = { ...older, ...newer };
  if (older?.dsaMeta && newer?.dsaMeta) merged.dsaMeta = { ...older.dsaMeta, ...newer.dsaMeta };
  return merged;
}

/** Debounced autosave for one page. Writes run one at a time so an older body never lands last. */
export function usePrepPageSaver(pageId: string): PrepPageSaver {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<PrepSaveStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [unsavedFields, setUnsavedFields] = useState<Patch>({});
  const queued = useRef<Patch | null>(null);
  const inFlight = useRef<Patch | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const writing = useRef<Promise<boolean>>(Promise.resolve(true));

  const syncUnsavedFields = useCallback(() => {
    const { doc: _doc, ...fields } = mergePatches(inFlight.current, queued.current);
    setUnsavedFields(fields);
  }, []);

  const writeOnce = useCallback(async () => {
    const patch = queued.current;
    if (!patch) return true;
    queued.current = null;
    inFlight.current = patch;
    setStatus("saving");
    try {
      const saved = await updatePrepPage(pageId, patch);
      updateCachedPrepPage(queryClient, pageId, () => saved);
      markPrepListsStale(queryClient, saved.page);
      inFlight.current = null;
      setError(null);
      setStatus(queued.current ? "saving" : "saved");
      return true;
    } catch (cause) {
      inFlight.current = null;
      queued.current = mergePatches(patch, queued.current);
      setError(cause instanceof Error ? cause.message : "Request failed");
      setStatus("failed");
      return false;
    } finally {
      syncUnsavedFields();
    }
  }, [pageId, queryClient, syncUnsavedFields]);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    writing.current = writing.current.then(writeOnce);
    return writing.current;
  }, [writeOnce]);

  const save = useCallback(
    (patch: Patch, options: { immediate?: boolean } = {}) => {
      queued.current = mergePatches(queued.current, patch);
      setStatus("saving");
      if (Object.keys(patch).some((key) => key !== "doc")) syncUnsavedFields();
      window.clearTimeout(timer.current);
      if (options.immediate) void flush();
      else timer.current = window.setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
    },
    [flush, syncUnsavedFields],
  );

  const discard = useCallback(() => {
    window.clearTimeout(timer.current);
    queued.current = null;
  }, []);

  const hasUnsavedDoc = useCallback(
    () => queued.current?.doc !== undefined || inFlight.current?.doc !== undefined,
    [],
  );

  useEffect(() => {
    const persistBeforeUnload = () => {
      if (!queued.current) return;
      const patch = mergePatches(inFlight.current, queued.current);
      const keepalive = JSON.stringify(patch).length < KEEPALIVE_LIMIT;
      void updatePrepPage(pageId, patch, { keepalive }).catch(() => {});
    };
    window.addEventListener("pagehide", persistBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", persistBeforeUnload);
      const patch = queued.current;
      if (!patch) return;
      // Reopening the page before this write lands must not show the text from before it.
      updateCachedPrepPage(queryClient, pageId, (detail) => applyPrepPatch(detail, patch));
      void flush();
    };
  }, [flush, pageId, queryClient]);

  return useMemo(
    () => ({ status, error, unsavedFields, save, flush, discard, hasUnsavedDoc }),
    [status, error, unsavedFields, save, flush, discard, hasUnsavedDoc],
  );
}
