import { expect, it } from "vitest";
import { navigation, partition, revealablePath } from "./window";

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

it("reveals only files inside the resumes folder", () => {
  const dir = "/Users/a/Library/Application Support/Nightswatch/data/resumes";
  expect(revealablePath(dir, `${dir}/app-1/Alex-Rivera-Resume.pdf`)).toBe(
    `${dir}/app-1/Alex-Rivera-Resume.pdf`,
  );
  for (const input of [
    dir,
    `${dir}-other/app-1/x.pdf`,
    `${dir}/../nightswatch.sqlite`,
    `${dir}/app-1/../../nightswatch.sqlite`,
    "/etc/passwd",
    "app-1/x.pdf",
    42,
    null,
  ])
    expect(revealablePath(dir, input)).toBeNull();
});
