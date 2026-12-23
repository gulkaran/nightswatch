// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createCompanyLogos } from "../src/lib/company-logos.js";
import { deferred } from "./deferred.js";

afterEach(() => vi.unstubAllGlobals());

it("frees blob URLs once their logo is dropped, even when the fetch finishes later", async () => {
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { revokeObjectURL });
  const pending = deferred<string>();
  const load = vi.fn((path: string) =>
    path === "/late" ? pending.promise : Promise.resolve("blob:kept"),
  );
  const logos = createCompanyLogos(load);
  logos.avatar("Shopify", "/kept");
  logos.avatar("Acme", "/late");
  await Promise.resolve();

  logos.retain(new Set(["/kept"]));
  expect(revokeObjectURL).not.toHaveBeenCalled();
  pending.resolve("blob:late");
  await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:late"));

  expect(logos.avatar("Shopify", "/kept").querySelector("img")?.getAttribute("src")).toBe(
    "blob:kept",
  );
  expect(load).toHaveBeenCalledTimes(2);
  logos.retain(new Set());
  expect(revokeObjectURL).toHaveBeenLastCalledWith("blob:kept");
});
