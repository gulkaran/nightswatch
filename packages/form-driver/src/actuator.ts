/** A file to attach. The bytes travel with it so any actuator can build the file. */
export interface FileRef {
  name: string;
  /** MIME type, such as `application/pdf`. */
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/**
 * The hands the Form Driver acts through. The extension implements it with DOM events and the
 * Submit Runner with trusted Playwright input; the driver never touches the page another way.
 */
export interface Actuator {
  /** Sets a control's value through its native setter, then fires input and change. */
  setValue(el: Element, text: string): Promise<void>;
  click(el: Element): Promise<void>;
  type(el: Element, text: string): Promise<void>;
  press(el: Element, key: string): Promise<void>;
  setFiles(el: HTMLInputElement, file: FileRef): Promise<void>;
}

type DomWindow = Window & typeof globalThis;

function windowOf(el: Element): DomWindow {
  const view = el.ownerDocument.defaultView;
  if (!view) {
    throw new Error("The element's document has no window");
  }
  return view as DomWindow;
}

/**
 * The prototype's `value` setter. React tracks a controlled input by shadowing `value` on the
 * element itself, so only the prototype's setter makes it see the change.
 */
function nativeValueSetter(el: Element): (value: string) => void {
  for (let proto = Object.getPrototypeOf(el); proto; proto = Object.getPrototypeOf(proto)) {
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      return (value) => setter.call(el, value);
    }
  }
  throw new Error(`A <${el.tagName.toLowerCase()}> has no value to set`);
}

function focus(el: Element): void {
  if ("focus" in el && typeof el.focus === "function") {
    el.focus();
  }
}

/** Legacy key codes for the named keys the Form Driver presses. */
const KEY_CODES: Readonly<Record<string, number>> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ArrowUp: 38,
  ArrowDown: 40,
};

function key(el: Element, type: "keydown" | "keypress" | "keyup", name: string): void {
  const win = windowOf(el);
  const event = new win.KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });
  // Workday's prompts act on Enter only when keyCode says 13, and the constructor leaves it 0.
  const code = KEY_CODES[name] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0);
  for (const legacy of ["keyCode", "which"]) {
    Object.defineProperty(event, legacy, { get: () => code });
  }
  el.dispatchEvent(event);
}

/** An Actuator that acts through DOM events, for a content script running inside the page. */
export function domActuator(): Actuator {
  return {
    async setValue(el, text) {
      const win = windowOf(el);
      nativeValueSetter(el)(text);
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
    },

    async click(el) {
      const win = windowOf(el);
      const pointer = (type: string) => {
        if (typeof win.PointerEvent === "function") {
          el.dispatchEvent(new win.PointerEvent(type, { bubbles: true, cancelable: true }));
        }
      };
      const mouse = (type: string) =>
        el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
      pointer("pointerdown");
      mouse("mousedown");
      focus(el);
      pointer("pointerup");
      mouse("mouseup");
      mouse("click");
    },

    async type(el, text) {
      const win = windowOf(el);
      const setValue = nativeValueSetter(el);
      focus(el);
      for (const char of text) {
        key(el, "keydown", char);
        key(el, "keypress", char);
        setValue(`${(el as HTMLInputElement).value}${char}`);
        el.dispatchEvent(
          new win.InputEvent("input", { bubbles: true, inputType: "insertText", data: char }),
        );
        key(el, "keyup", char);
      }
    },

    async press(el, name) {
      key(el, "keydown", name);
      key(el, "keyup", name);
    },

    async setFiles(el, file) {
      const win = windowOf(el);
      const transfer = new win.DataTransfer();
      transfer.items.add(new win.File([file.bytes], file.name, { type: file.type }));
      el.files = transfer.files;
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
    },
  };
}
