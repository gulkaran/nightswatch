import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { domActuator } from "../src/index.js";

function page(html: string) {
  return new JSDOM(`<!doctype html><body>${html}</body>`, { url: "https://example.com/apply" });
}

/**
 * React's value tracker: it shadows `value` on the element and drops an input event when the
 * value it last saw equals the element's value, so a write through `el.value = ...` goes unseen.
 */
function trackLikeReact(input: HTMLInputElement) {
  const proto = Object.getPrototypeOf(input);
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  let tracked = input.value;
  Object.defineProperty(input, "value", {
    configurable: true,
    get: () => descriptor?.get?.call(input),
    set: (next: string) => {
      tracked = next;
      descriptor?.set?.call(input, next);
    },
  });
  const seen: string[] = [];
  input.addEventListener("input", () => {
    if (tracked !== input.value) {
      tracked = input.value;
      seen.push(input.value);
    }
  });
  return seen;
}

describe("domActuator", () => {
  it("sets a value React sees, then fires change", async () => {
    const dom = page('<input id="name">');
    const input = dom.window.document.getElementById("name") as HTMLInputElement;
    const seen = trackLikeReact(input);
    const events: string[] = [];
    input.addEventListener("input", () => events.push("input"));
    input.addEventListener("change", () => events.push("change"));

    await domActuator().setValue(input, "Ada Lovelace");

    expect(seen).toEqual(["Ada Lovelace"]);
    expect(events).toEqual(["input", "change"]);
    expect(input.value).toBe("Ada Lovelace");
  });

  it("types one input event per character", async () => {
    const dom = page('<input id="school">');
    const input = dom.window.document.getElementById("school") as HTMLInputElement;
    const values: string[] = [];
    input.addEventListener("input", () => values.push(input.value));

    await domActuator().type(input, "McM");

    expect(values).toEqual(["M", "Mc", "McM"]);
  });

  it("clicks with the mouse sequence a widget listens for and toggles checkboxes", async () => {
    const dom = page('<input type="checkbox" id="consent"><div id="option">Canada</div>');
    const doc = dom.window.document;
    const box = doc.getElementById("consent") as HTMLInputElement;
    const option = doc.getElementById("option") as HTMLElement;
    const events: string[] = [];
    for (const type of ["mousedown", "mouseup", "click"]) {
      option.addEventListener(type, () => events.push(type));
    }

    await domActuator().click(box);
    await domActuator().click(option);

    expect(box.checked).toBe(true);
    expect(events).toEqual(["mousedown", "mouseup", "click"]);
  });

  it("sends Enter through the native event properties visible to page listeners", async () => {
    const { window } = page("<input>");
    const input = window.document.querySelector("input") as HTMLInputElement;
    const codes: number[] = [];
    input.addEventListener("keydown", (event) => {
      // Page scripts see the native event, without an extension's own property overrides.
      for (const key of ["keyCode", "which"]) {
        codes.push(Reflect.get(window.KeyboardEvent.prototype, key, event));
      }
    });
    await domActuator().press(input, "Enter");
    expect(codes).toEqual([13, 13]);
  });

  it("presses a key", async () => {
    const dom = page('<input id="search">');
    const input = dom.window.document.getElementById("search") as HTMLInputElement;
    const keys: string[] = [];
    input.addEventListener("keydown", (event) => keys.push(event.key));

    await domActuator().press(input, "Escape");

    expect(keys).toEqual(["Escape"]);
  });
});
