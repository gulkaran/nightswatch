import { createHash } from "node:crypto";
import { resolve, sep } from "node:path";
import { webUrl } from "./connection";

export function partition(origin: string) {
  return `persist:remote-${createHash("sha256").update(origin).digest("hex")}`;
}

export function navigation(origin: string | null, target: string) {
  const url = webUrl(target);
  if (!origin || !url) return "deny";
  return url.origin === origin ? "allow" : "external";
}

export function focusWindow(win: Electron.BrowserWindow) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** The absolute path a window asked to reveal, or null unless it lies inside `dir`. */
export function revealablePath(dir: string, input: unknown) {
  if (typeof input !== "string") return null;
  const target = resolve(input);
  return target.startsWith(resolve(dir) + sep) ? target : null;
}
