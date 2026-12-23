import { launcherJob } from "./lib/launcher.js";
import { tellExtension } from "./lib/messages.js";

declare const navigation: EventTarget;

let job: string | null = null;
let panel: HTMLIFrameElement | null = null;
let key = "";
const host = document.createElement("nightswatch-panel");
const root = host.attachShadow({ mode: "closed" });
const space = new CSSStyleSheet();
const style = document.createElement("style");
style.textContent = `
  :host { all: initial; display:block; position: fixed; z-index: 2147483646; top: 20px; right: 20px;
    width: min(348px, calc(100vw - 40px)); border-radius: 16px; overflow: hidden;
    box-shadow: 0 8px 32px #0002, 0 0 0 1px #80808030; }
  @media (max-width: 1119px) { :host { position: absolute; top: 16px; right: 50%; transform: translateX(50%); } }
  iframe { display:block; width:100%; height:0; max-height:calc(100dvh - 40px); border:0; }
`;
root.append(style);

const observer = new MutationObserver(() => {
  if (panel && !host.isConnected) show();
});

function hide() {
  observer.disconnect();
  if (!panel) return;
  host.remove();
  panel.remove();
  panel = null;
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== space);
}

function show() {
  if (host.isConnected) return;
  hide();
  panel = document.createElement("iframe");
  panel.title = "Nightswatch";
  panel.allow = "clipboard-write";
  key = crypto.randomUUID();
  panel.src = chrome.runtime.getURL(`sidepanel.html#${key}`);
  root.append(panel);
  document.adoptedStyleSheets.push(space);
  document.body.append(host);
  observer.observe(document.body, { childList: true });
  observer.observe(document.documentElement, { childList: true });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.kind === "panel.show") {
    show();
    respond(true);
    return;
  }
  if (!panel || message.key !== key) return;
  respond(true);
  if (message.kind === "panel.close") hide();
  if (message.kind === "panel.resize") {
    panel.style.height = `${message.height}px`;
    space.replaceSync(`
      @media (min-width: 1120px) and (max-width: 1780px) { html { margin-right: 368px } }
      @media (max-width: 1119px) { html { margin-top: min(${message.height + 32}px, 100dvh) } }
    `);
  }
});

async function refresh() {
  const url = location.href;
  const next = launcherJob(new URL(url)) ?? (await tellExtension({ kind: "frame.lookup", url }));
  if (location.href !== url) return;
  if (job === next) return;
  job = next;
  hide();
  if (job) show();
}

navigation.addEventListener("currententrychange", refresh);
refresh();
