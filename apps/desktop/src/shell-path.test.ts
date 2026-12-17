import { expect, it } from "vitest";
import { extractPath, shellPath } from "./shell-path";

it("keeps spaces and ignores startup and logout messages", () => {
  expect(extractPath("hello\n\x1eNIGHTSWATCH_PATH=/foo bar:/bin\x1ebye")).toBe("/foo bar:/bin");
  expect(extractPath("NIGHTSWATCH_PATH=/bad")).toBeUndefined();
});
it("keeps the inherited PATH when the shell cannot launch", async () => {
  expect(await shellPath("/missing/shell")).toBe(process.env.PATH);
});
