// The resume's second path onto a page: Chrome's debugging protocol sets a file input's files the
// way a person picking a file does, with trusted events, for portals that ignore a DataTransfer.
// DOM.setFileInputFiles takes a path on disk, so the file is saved through chrome.downloads first.
import type { WireFile } from "./messages.js";

type Session = chrome.debugger.DebuggerSession;

/** How long saving the resume to disk may take before the attach gives up. */
const DOWNLOAD_TIMEOUT_MS = 15_000;
/** How long Chrome takes to report the frames it auto-attaches. */
const CHILD_SESSIONS_SETTLE_MS = 400;

async function send<T>(
  session: Session,
  method: string,
  params?: Record<string, unknown>,
): Promise<T> {
  return (await chrome.debugger.sendCommand(session, method, params)) as T;
}

/**
 * Saves the file where the debugger can read it and resolves with its absolute path. Each
 * application keeps its own folder, so the name the employer sees never gains a " (1)".
 */
export function saveToDisk(file: WireFile, folder: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let id: number | null = null;
    // A small data: URL can finish before download() resolves, so changes are held until the id
    // is known. onChanged reports each transition once and never again.
    const early: chrome.downloads.DownloadDelta[] = [];
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(onChanged);
      settle();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("Saving the resume to disk timed out"))),
      DOWNLOAD_TIMEOUT_MS,
    );
    const handle = (delta: chrome.downloads.DownloadDelta) => {
      if (delta.state?.current === "complete") {
        finish(() => {
          chrome.downloads.search({ id: delta.id }).then(([item]) => {
            if (item?.filename) {
              resolve(item.filename);
            } else {
              reject(new Error("The saved resume has no path"));
            }
          }, reject);
        });
      } else if (delta.state?.current === "interrupted") {
        finish(() => reject(new Error("Saving the resume to disk was interrupted")));
      }
    };
    const onChanged = (delta: chrome.downloads.DownloadDelta) => {
      if (id === null) {
        early.push(delta);
      } else if (delta.id === id) {
        handle(delta);
      }
    };
    chrome.downloads.onChanged.addListener(onChanged);
    chrome.downloads
      .download({
        url: `data:${file.type};base64,${file.base64}`,
        filename: `Nightswatch/${folder}/${file.name}`,
        conflictAction: "overwrite",
        saveAs: false,
      })
      .then(
        (downloadId) => {
          id = downloadId;
          for (const delta of early.filter((entry) => entry.id === downloadId)) {
            handle(delta);
          }
        },
        (error: unknown) => finish(() => reject(error)),
      );
  });
}

/** The node carrying the marker in one session's documents, or null when it holds none. */
async function findMarked(session: Session, selector: string): Promise<number | null> {
  await send(session, "DOM.getDocument", { depth: 0 });
  const { searchId, resultCount } = await send<{ searchId: string; resultCount: number }>(
    session,
    "DOM.performSearch",
    { query: selector, includeUserAgentShadowDOM: false },
  );
  try {
    if (resultCount === 0) {
      return null;
    }
    const { nodeIds } = await send<{ nodeIds: number[] }>(session, "DOM.getSearchResults", {
      searchId,
      fromIndex: 0,
      toIndex: resultCount,
    });
    return nodeIds.find((id) => id > 0) ?? null;
  } finally {
    await send(session, "DOM.discardSearchResults", { searchId }).catch(() => {});
  }
}

/** Sessions for the tab's cross-origin frames, which run in processes of their own. */
async function childSessions(tabId: number): Promise<Session[]> {
  const sessions: Session[] = [];
  const onEvent = (source: Session, method: string, params?: object) => {
    if (source.tabId === tabId && method === "Target.attachedToTarget") {
      const { sessionId, targetInfo } = params as {
        sessionId: string;
        targetInfo: { type: string };
      };
      if (targetInfo.type === "iframe") {
        sessions.push({ tabId, sessionId });
      }
    }
  };
  chrome.debugger.onEvent.addListener(onEvent);
  try {
    await send({ tabId }, "Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    await new Promise((resolve) => setTimeout(resolve, CHILD_SESSIONS_SETTLE_MS));
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
  }
  return sessions;
}

function attachError(error: unknown): Error {
  const text = error instanceof Error ? error.message : String(error);
  // Chrome lets one debugger client hold a tab, and DevTools counts as one.
  return new Error(
    /already attached/i.test(text) ? "Close DevTools on this tab, then try again" : text,
  );
}

/** Hands the file input carrying `marker` the file at `path`, wherever in the tab it renders. */
export async function setFilesWithDebugger(
  tabId: number,
  marker: { attribute: string; value: string },
  path: string,
): Promise<void> {
  const root: Session = { tabId };
  try {
    await chrome.debugger.attach(root, "1.3");
  } catch (error) {
    throw attachError(error);
  }
  try {
    const selector = `[${marker.attribute}="${marker.value}"]`;
    for (const session of [root, ...(await childSessions(tabId))]) {
      const nodeId = await findMarked(session, selector);
      if (nodeId !== null) {
        await send(session, "DOM.setFileInputFiles", { files: [path], nodeId });
        return;
      }
    }
    throw new Error("The debugger couldn't find the upload field");
  } finally {
    await chrome.debugger.detach(root).catch(() => {});
  }
}
