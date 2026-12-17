import { createHash } from "node:crypto";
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
