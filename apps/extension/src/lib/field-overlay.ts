import { domActuator } from "@nightswatch/form-driver";
import type { ChatMessage, FieldAnswer } from "@nightswatch/shared";
import { h } from "./dom.js";
import { layoutFor, reconciled } from "./frame.js";
import { type FrameJob, errorText, tellExtension } from "./messages.js";
import { flashVerified } from "./walk.js";

type Control = HTMLInputElement | HTMLTextAreaElement;
interface Target {
  applicationId: string;
  fieldKey: string;
  label: string;
  input: Control;
  state: "processing" | "ready";
}
interface Badge extends Target {
  button: HTMLButtonElement;
  visible: boolean;
  undo?: string;
  sending?: boolean;
}

const styles = `
  :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483645;
    color: #172033; font: 13px/1.45 system-ui, sans-serif; color-scheme: light }
  * { box-sizing: border-box }
  [hidden] { display: none !important }
  button, textarea { font: inherit; color: inherit; border: 0; background: none; padding: 0 }
  button { cursor: pointer; display: grid; place-items: center }
  button:focus-visible { outline: 2px solid #3972de; outline-offset: 2px }
  .badge, .chat { position: absolute; pointer-events: auto; background: white;
    border: 1px solid #dce1e9; box-shadow: 0 2px 7px #13244e20 }
  .badge { width: 26px; height: 26px; border-radius: 50% }
  .badge:hover { border-color: #8b9aba }
  button:disabled { cursor: progress }
  button:disabled::after { content: ""; position: absolute; inset: -2px; border: 2px solid #3972de26;
    border-top-color: #3972de; border-radius: 50%; animation: spin 1s linear infinite }
  @keyframes spin { to { transform: rotate(360deg) } }
  .chat { width: min(316px, 100vw - 16px); border-radius: 14px; padding: 10px;
    box-shadow: 0 8px 32px #13244e24; z-index: 1 }
  .history { max-height: min(164px, 35vh); overflow: auto; overscroll-behavior: contain }
  p { margin: 0 0 8px; white-space: pre-wrap; overflow-wrap: anywhere }
  .user { margin-left: auto; max-width: 90%; width: fit-content; border-radius: 10px; background: #eff3fa; padding: 5px 9px }
  .undo { color: #576985; margin: 0 0 6px auto; font-size: 12px }
  .undo:hover { text-decoration: underline }
  .error { color: #ad3333 }
  .composer { display: flex; align-items: flex-end; gap: 8px }
  textarea { flex: 1; min-width: 0; resize: none; outline: none; padding: 5px; line-height: 18px; field-sizing: content; max-height: 90px }
  .send { position: relative; background: #172033; color: white; border-radius: 50%; width: 28px; height: 28px; font-size: 18px }
  .send:disabled { color: transparent }
  .send:disabled::after { inset: 6px; border-color: #ffffff55; border-top-color: white }
`;

function showChat(badge: Badge, changed: (answer?: FieldAnswer) => void) {
  const { applicationId, fieldKey, input, label } = badge;
  const history = h("div", { class: "history", role: "log" });
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const undo = h(
    "button",
    { type: "button", class: "undo", hidden: badge.undo === undefined },
    "Undo",
  );
  const prompt = h("textarea", {
    rows: 1,
    placeholder: "Ask for an edit…",
    "aria-label": "Ask for an edit",
  });
  const send = h(
    "button",
    { type: "button", class: "send", "aria-label": "Send edit", disabled: badge.sending },
    "↑",
  );
  const panel = h(
    "div",
    { class: "chat", role: "dialog", "aria-label": label },
    history,
    undo,
    error,
    h("div", { class: "composer" }, prompt, send),
  );
  function render(messages: ChatMessage[]) {
    history.replaceChildren(
      ...messages.map(({ role, content }) => h("p", { class: role }, content)),
    );
    history.scrollTop = history.scrollHeight;
  }
  function fail(reason: unknown) {
    error.textContent = errorText(reason);
    error.hidden = false;
  }
  let revised = false;
  void tellExtension({ kind: "frame.field_chat", applicationId, fieldKey })
    .then(({ messages }) => {
      if (!revised) render(messages);
    })
    .catch((reason) => {
      if (!revised) fail(reason);
    });

  async function write(text: string) {
    await domActuator().setValue(input, text);
    if (input.value !== text) throw new Error("The form did not accept this edit.");
    flashVerified(input);
  }
  undo.onclick = async () => {
    if (badge.undo === undefined || badge.sending) return;
    try {
      await write(badge.undo);
      badge.undo = undefined;
      undo.hidden = true;
      changed();
    } catch (reason) {
      fail(reason);
    }
  };
  async function submit() {
    const instruction = prompt.value.trim();
    if (!instruction || badge.sending) return;
    const currentText = input.value;
    send.disabled = badge.sending = prompt.readOnly = true;
    error.hidden = true;
    try {
      const result = await tellExtension({
        kind: "frame.revise_field",
        applicationId,
        fieldKey,
        edit: { instruction, currentText, fieldLabel: label },
      });
      if (!input.isConnected || !badge.button.isConnected) return;
      revised = true;
      render(result.messages);
      changed(result.answer);
      if (input.value !== currentText) throw new Error("The field changed. Your edits were kept.");
      await write(result.text);
      badge.undo = currentText;
      undo.hidden = false;
      prompt.value = "";
      if (panel.isConnected) prompt.focus({ preventScroll: true });
    } catch (reason) {
      fail(reason);
    } finally {
      send.disabled = badge.sending = prompt.readOnly = false;
    }
  }
  send.onclick = () => void submit();
  prompt.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void submit();
    }
    if (event.key !== "Escape") event.stopPropagation();
  };
  return { panel, prompt };
}

function createLayer(onChange: (key: string, answer?: FieldAnswer) => void) {
  // A closed root keeps the composer out of the driver's deep form extraction.
  const host = document.createElement("nightswatch-field-overlays");
  const root = host.attachShadow({ mode: "closed" });
  root.append(h("style", {}, styles));
  document.documentElement.append(host);
  const badges = new Map<Control, Badge>();
  let active: { badge: Badge; panel: HTMLElement } | undefined;
  let frame = 0;
  const listeners = new AbortController();
  const resize = new ResizeObserver(schedule);
  const intersection = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const badge = badges.get(entry.target as Control);
      if (badge) badge.visible = entry.isIntersecting;
    }
    schedule();
  });
  function close() {
    if (!active) return;
    resize.unobserve(active.panel);
    active.panel.remove();
    active = undefined;
  }
  function remove(badge: Badge) {
    if (active?.badge === badge) close();
    resize.unobserve(badge.input);
    intersection.unobserve(badge.input);
    badge.button.remove();
    badges.delete(badge.input);
  }
  function position() {
    frame = 0;
    for (const badge of badges.values()) {
      const { input, button } = badge;
      if (!input.isConnected) {
        remove(badge);
        continue;
      }
      const rect = input.getBoundingClientRect();
      button.hidden =
        !badge.visible ||
        !rect.width ||
        !rect.height ||
        rect.bottom <= 0 ||
        rect.top >= innerHeight ||
        rect.right <= 0 ||
        rect.left >= innerWidth ||
        !input.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (button.hidden) {
        if (active?.badge === badge) close();
        continue;
      }
      const x = Math.max(4, Math.min(rect.right - 30, innerWidth - 30));
      const y = Math.max(4, rect.top + 4);
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
      if (active?.badge !== badge) continue;
      const { panel } = active;
      const panelEdge = document.querySelector("nightswatch-panel")?.getBoundingClientRect();
      const right =
        panelEdge && panelEdge.bottom > y && panelEdge.left > x ? panelEdge.left : innerWidth;
      const left = x + 34 + panel.offsetWidth < right - 8 ? x + 34 : x + 26 - panel.offsetWidth;
      const top =
        y + 34 + panel.offsetHeight < innerHeight - 8 ? y + 34 : y - 8 - panel.offsetHeight;
      panel.style.left = `${Math.max(8, Math.min(left, innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.top = `${Math.max(8, top)}px`;
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(position);
  }
  function toggle(badge: Badge) {
    const same = active?.badge === badge;
    close();
    if (same || badge.sending) return;
    const { panel, prompt } = showChat(badge, (answer) => onChange(badge.fieldKey, answer));
    root.append(panel);
    active = { badge, panel };
    resize.observe(panel);
    schedule();
    prompt.focus({ preventScroll: true });
  }
  const options = { capture: true, signal: listeners.signal };
  window.addEventListener("scroll", schedule, options);
  window.addEventListener("resize", schedule, options);
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target !== host) close();
    },
    options,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (active && event.key === "Escape") {
        event.stopPropagation();
        active.badge.button.focus({ preventScroll: true });
        close();
      }
    },
    options,
  );
  return {
    sync(targets: Target[]) {
      for (const badge of badges.values()) {
        if (
          !targets.some(
            (t) =>
              t.input === badge.input &&
              t.applicationId === badge.applicationId &&
              t.fieldKey === badge.fieldKey,
          )
        )
          remove(badge);
      }
      for (const target of targets) {
        const { input, state } = target;
        let badge = badges.get(input);
        if (!badge) {
          const button = h(
            "button",
            { type: "button", class: "badge", hidden: true },
            h("img", {
              src: chrome.runtime.getURL("nightswatch-crow.png"),
              alt: "",
              width: 20,
              height: 20,
            }),
          );
          const item = { ...target, button, visible: false };
          badge = item;
          button.onclick = () => toggle(item);
          badges.set(input, item);
          root.append(button);
          resize.observe(input);
          intersection.observe(input);
        }
        badge.state = state;
        badge.label = target.label;
        const { button } = badge;
        button.disabled = badge.state === "processing";
        button.title = button.disabled ? "Drafting answer…" : "Edit with Nightswatch AI";
        button.setAttribute("aria-label", button.title);
        if (button.disabled && active?.badge === badge) close();
      }
      schedule();
    },
    dispose() {
      listeners.abort();
      cancelAnimationFrame(frame);
      intersection.disconnect();
      resize.disconnect();
      host.remove();
    },
  };
}

let layer: ReturnType<typeof createLayer> | undefined;

export function syncOverlays(
  job: FrameJob,
  pending: ReadonlyMap<string, string | undefined>,
  onChange: (key: string, answer?: FieldAnswer) => void,
) {
  if (!layer && !pending.size && !job.fields.some(({ answer }) => answer.origin === "ai")) return;
  const targets: Target[] = [];
  const answers = new Map(job.fields.map(({ field, answer }) => [field.key, answer]));
  for (const {
    field,
    page: { widget },
  } of reconciled(document, layoutFor(job), job) ?? []) {
    if (
      field.source === "profile" ||
      (field.kind !== "text" && field.kind !== "textarea") ||
      (widget.kind !== "text" && widget.kind !== "textarea") ||
      widget.input.getAttribute("role") === "spinbutton"
    )
      continue;
    const answer = answers.get(field.key);
    const processing = pending.has(field.key);
    // A fresh page can have an empty control and an existing draft with chat history.
    if (
      !processing &&
      !(answer?.origin === "ai" && answer.value?.kind === "text" && answer.value.text.trim())
    )
      continue;
    targets.push({
      applicationId: job.applicationId,
      fieldKey: field.key,
      label: field.label,
      input: widget.input,
      state: processing ? "processing" : "ready",
    });
  }
  if (!targets.length) {
    layer?.dispose();
    layer = undefined;
    return;
  }
  layer ??= createLayer(onChange);
  layer.sync(targets);
}
