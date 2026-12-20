import { expect, it } from "vitest";
import { canRevealFiles } from "./reveal.js";

it("reveals files only on macOS for a loopback peer", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    expect(canRevealFiles("darwin", address)).toBe(true);
    expect(canRevealFiles("linux", address)).toBe(false);
  }
  for (const address of ["192.168.1.20", "100.64.0.7", "::ffff:10.0.0.2", "127.0.0.2", undefined]) {
    expect(canRevealFiles("darwin", address)).toBe(false);
  }
});
