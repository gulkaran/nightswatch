// @vitest-environment jsdom
import { GENERIC_BOARD_LAYOUT } from "@nightswatch/form-driver";
import { expect, it, vi } from "vitest";
import { expandLinkRows } from "../src/lib/link-rows.js";

it("expands just the numbered link rows needed and leaves manual values alone on repeat fills", async () => {
  document.body.innerHTML = `<form><label>Full Name<input name="name"></label><label>Link 1<input name="site1" value="manual"></label><button type="button">Add Another Link</button></form>`;
  let count = 1;
  const button = document.querySelector("button");
  if (!button) throw new Error("Expected button");
  button.onclick = () => {
    count++;
    button.insertAdjacentHTML(
      "beforebegin",
      `<label>Link ${count}<input name="site${count}"></label>`,
    );
  };
  await expandLinkRows(document, GENERIC_BOARD_LAYOUT, 3);
  await expandLinkRows(document, GENERIC_BOARD_LAYOUT, 3);
  expect(count).toBe(3);
  expect(document.querySelector<HTMLInputElement>("[name=site1]")?.value).toBe("manual");
});

it("never clicks a submit button to create a row", async () => {
  document.body.innerHTML = `<form><label>Full Name<input name="name"></label><label>Link 1<input name="site1"></label><button>Add Link</button></form>`;
  const click = vi.fn();
  document.querySelector("button")?.addEventListener("click", click);
  await expandLinkRows(document, GENERIC_BOARD_LAYOUT, 2);
  expect(click).not.toHaveBeenCalled();
});
