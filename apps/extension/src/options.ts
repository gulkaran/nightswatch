// Connects the extension to a Nightswatch engine: its address, a pairing code from Settings,
// and the connection's live state.
import {
  type ConnectionState,
  type StoredConnection,
  describeConnection,
  directConnection,
  loadConnection,
  onConnectionChanged,
  probeConnection,
  saveConnection,
} from "./lib/connection.js";
import { h } from "./lib/dom.js";
import { normalizeEngineUrl, pair } from "./lib/engine.js";
import { errorText } from "./lib/messages.js";

const STATUS_POLL_MS = 3_000;

const root = document.getElementById("app") as HTMLElement;
let stored: StoredConnection = { engineUrl: "", pairing: null };
let state: ConnectionState | null = null;
let message: { tone: "error" | "success"; text: string } | null = null;
let pairing = false;

function defaultDeviceName(): string {
  const platform = navigator.platform.toLowerCase();
  const os = platform.startsWith("mac")
    ? "macOS"
    : platform.startsWith("win")
      ? "Windows"
      : platform.includes("linux")
        ? "Linux"
        : "this computer";
  return `Chrome on ${os}`;
}

async function refresh(): Promise<void> {
  stored = await loadConnection();
  state = await probeConnection(stored);
  renderStatus();
}

async function submitPairing(form: HTMLFormElement): Promise<void> {
  const data = new FormData(form);
  const engineUrl = normalizeEngineUrl(String(data.get("engineUrl") ?? ""));
  const code = String(data.get("code") ?? "").trim();
  const deviceName = String(data.get("deviceName") ?? "").trim() || defaultDeviceName();
  if (!engineUrl) {
    message = {
      tone: "error",
      text: "Enter the address Nightswatch runs at, such as http://127.0.0.1:3000.",
    };
    render();
    return;
  }
  if (!code) {
    message = { tone: "error", text: "Enter the pairing code from Nightswatch Settings." };
    render();
    return;
  }
  pairing = true;
  message = null;
  render();
  try {
    const paired = await pair(engineUrl, code, deviceName);
    await saveConnection(
      await directConnection(
        {
          engineUrl,
          pairing: { token: paired.token, deviceName: paired.extension.deviceName },
        },
        paired.engineUrl,
      ),
    );
    message = { tone: "success", text: `Paired as ${paired.extension.deviceName}.` };
  } catch (error) {
    message = { tone: "error", text: errorText(error) };
  } finally {
    pairing = false;
  }
  await refresh();
  render();
}

async function disconnect(): Promise<void> {
  await saveConnection({ engineUrl: stored.engineUrl, pairing: null });
  message = null;
  await refresh();
  render();
}

function statusLine(): HTMLElement {
  const tone = state?.kind === "connected" ? "ok" : state?.kind === "unreachable" ? "down" : "warn";
  return h(
    "p",
    { class: `status status--${tone}`, role: "status", id: "connection-status" },
    h("span", { class: "dot", "aria-hidden": "true" }),
    state ? describeConnection(state) : "Checking the connection…",
  );
}

function renderStatus(): void {
  document.getElementById("connection-status")?.replaceWith(statusLine());
  document.getElementById("disconnect")?.toggleAttribute("hidden", !stored.pairing);
}

function render(): void {
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (event: Event) => {
        event.preventDefault();
        void submitPairing(event.currentTarget as HTMLFormElement);
      },
    },
    h(
      "label",
      { class: "field" },
      h("span", { class: "field__label" }, "Nightswatch address"),
      h("input", {
        name: "engineUrl",
        type: "url",
        value: stored.engineUrl,
        required: true,
        autocomplete: "url",
        spellcheck: "false",
      }),
      h(
        "span",
        { class: "field__hint" },
        "Where the engine runs: this computer, or your homelab over Tailscale.",
      ),
    ),
    h(
      "label",
      { class: "field" },
      h("span", { class: "field__label" }, "Pairing code"),
      h("input", {
        name: "code",
        placeholder: "ABCD-EFGH",
        autocomplete: "off",
        spellcheck: "false",
      }),
      h(
        "span",
        { class: "field__hint" },
        "In Nightswatch, open Settings, then Connections, and press Pair extension.",
      ),
    ),
    h(
      "label",
      { class: "field" },
      h("span", { class: "field__label" }, "This browser's name"),
      h("input", { name: "deviceName", value: stored.pairing?.deviceName ?? defaultDeviceName() }),
    ),
    h(
      "div",
      { class: "actions" },
      h(
        "button",
        { type: "submit", class: "button button--primary", disabled: pairing },
        pairing ? "Pairing…" : stored.pairing ? "Pair again" : "Pair",
      ),
      h(
        "button",
        {
          type: "button",
          id: "disconnect",
          class: "button",
          hidden: !stored.pairing,
          onclick: () => void disconnect(),
        },
        "Forget this pairing",
      ),
    ),
  );
  root.replaceChildren(
    h(
      "main",
      { class: "page" },
      h("h1", { class: "page__title" }, "Nightswatch"),
      paragraphFor("Fills the applications Nightswatch prepared, in this browser."),
      statusLine(),
      message && h("p", { class: `notice notice--${message.tone}`, role: "alert" }, message.text),
      form,
      h(
        "p",
        { class: "text text--muted" },
        `Extension id ${chrome.runtime.id}. Set NIGHTSWATCH_EXTENSION_ID to it to let only this extension call the engine.`,
      ),
    ),
  );
}

function paragraphFor(text: string): HTMLElement {
  return h("p", { class: "text" }, text);
}

onConnectionChanged(() => void refresh());
setInterval(() => {
  if (document.visibilityState === "visible") {
    void refresh();
  }
}, STATUS_POLL_MS);

void refresh().then(render);
