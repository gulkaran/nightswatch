import { expect, it } from "vitest";
import { loadConfig } from "./config.js";

it("allows the OS to assign a port without changing the default", () => {
  expect(loadConfig({ NIGHTSWATCH_PORT: "0" }).port).toBe(0);
  expect(loadConfig({}).port).toBe(3000);
  for (const port of ["-1", "65536", "1.5"]) {
    expect(() => loadConfig({ NIGHTSWATCH_PORT: port })).toThrow();
  }
});
