import { launcherJob } from "./lib/launcher.js";
import { tellExtension } from "./lib/messages.js";

declare const navigation: EventTarget;

let job: string | null = null;
let launcher: HTMLElement | undefined;

function refresh(): void {
  const next = launcherJob(new URL(location.href));
  if (next === job) return;
  job = next;
  launcher?.remove();
  if (!job) return;

  launcher = document.createElement("div");
  const root = launcher.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; display: flex;
        border-radius: 20px; background: #18181b; box-shadow: 0 2px 10px #0003; }
      button { background: transparent; border: none; color: white; font: 600 13px system-ui;
        cursor: pointer; padding: 0 10px 0 15px; height: 36px; border-radius: 20px; }
      button + button { color: #d4d4d8; font-size: 18px; padding: 0; width: 36px; }
      button:hover { background: #ffffff20; }
      button:focus-visible { outline: 2px solid #60a5fa; }
    </style>
    <button type="button" aria-label="Open Nightswatch">Nightswatch</button>
    <button type="button" aria-label="Dismiss Nightswatch">×</button>`;
  const [open, dismiss] = root.querySelectorAll("button");
  open?.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    void tellExtension({ kind: "frame.open_panel" }).catch(() => {
      open.textContent = "Open Nightswatch from the toolbar";
    });
  });
  dismiss?.addEventListener("click", () => launcher?.remove());
  document.body.append(launcher);
}

navigation.addEventListener("currententrychange", refresh);
refresh();
