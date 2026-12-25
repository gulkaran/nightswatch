import { expect, it } from "vitest";
import { allowPermission, navigation, partition } from "./window";

const origin = "https://home.test";
it("keeps application routes in Electron and sends other sites outside", () => {
  expect(navigation(origin, `${origin}/apps/ramp`)).toBe("allow");
  for (const url of [
    `${origin}.example`,
    "http://home.test",
    `${origin}:444`,
    "https://jobs.example/apply",
  ])
    expect(navigation(origin, url)).toBe("external");
});

it("blocks setup navigation, credentials and non-web schemes", () => {
  expect(navigation(null, origin)).toBe("deny");
  for (const url of [
    "file:///tmp",
    "javascript:alert(1)",
    "https://token@home.test",
    "blob:https://home.test/id",
    "mailto:a@example.com",
  ])
    expect(navigation(origin, url)).toBe("deny");
});

it("persists separate sessions even on the same host", () => {
  expect(partition(origin)).toMatch(/^persist:/);
  expect(partition(origin)).toBe(partition(origin));
  expect(new Set([origin, `${origin}:444`, "http://home.test"].map(partition)).size).toBe(3);
});

it("allows clipboard writes only for same-origin main frames", () => {
  expect(
    allowPermission(origin, "clipboard-sanitized-write", `${origin}/automation/connections`, true),
  ).toBe(true);
  expect(allowPermission(origin, "clipboard-sanitized-write", origin, true)).toBe(true);
  expect(
    allowPermission(origin, "clipboard-sanitized-write", `${origin}/automation/connections`, false),
  ).toBe(false);
});

it("denies non-clipboard-write permissions and untrusted origins", () => {
  for (const permission of [
    "clipboard-read",
    "notifications",
    "media",
    "geolocation",
    "openExternal",
  ]) {
    expect(allowPermission(origin, permission, `${origin}/automation/connections`, true)).toBe(
      false,
    );
  }
  expect(allowPermission(null, "clipboard-sanitized-write", origin, true)).toBe(false);
  expect(allowPermission(null, "clipboard-sanitized-write", "file:///tmp/connect.html", true)).toBe(
    false,
  );
  expect(allowPermission(origin, "clipboard-sanitized-write", undefined, true)).toBe(false);
  for (const url of [
    "https://other.test/automation/connections",
    `${origin}.example`,
    "http://home.test",
    `${origin}:444`,
    "file:///tmp/connect.html",
  ]) {
    expect(allowPermission(origin, "clipboard-sanitized-write", url, true)).toBe(false);
  }
});
