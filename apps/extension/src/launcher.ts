import { launcherJob } from "./lib/launcher.js";
import { tellExtension } from "./lib/messages.js";

declare const navigation: EventTarget;

const PANEL_WIDTH_PX = 360;

let job: string | null = null;
let panel: HTMLIFrameElement | null = null;
let key = "";
const host = document.createElement("nightswatch-panel");
const root = host.attachShadow({ mode: "closed" });
const space = new CSSStyleSheet();
space.replaceSync(`
  html { scrollbar-width: none !important; }
  @media (min-width: 1120px) { html { margin-right: ${PANEL_WIDTH_PX}px !important; } }
`);
const style = document.createElement("style");
style.textContent = `
  :host {
    all: initial;
    color-scheme: light dark;
    box-sizing: border-box;
    display: block;
    position: fixed;
    z-index: 2147483646;
    top: 0;
    right: 0;
    bottom: 0;
    width: ${PANEL_WIDTH_PX}px;
    max-width: 100vw;
    height: 100dvh;
    overflow: hidden;
    border-left: 1px solid #80808033;
    background: light-dark(#ffffff, #18181b);
    box-shadow: -4px 0 24px #00000024;
  }
  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
  }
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
  if (message.kind === "panel.hide") {
    hide();
    respond(true);
    return;
  }
  if (!panel || message.key !== key) return;
  respond(true);
  if (message.kind === "panel.close") hide();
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
