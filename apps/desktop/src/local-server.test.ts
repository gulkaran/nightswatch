import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { startLocalServer } from "./local-server";

vi.mock("./shell-path", () => ({ shellPath: async () => process.env.PATH }));
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function start(script: string, onExit = vi.fn(), timeout = 3000) {
  const dir = mkdtempSync(join(tmpdir(), "desktop-server-"));
  dirs.push(dir);
  mkdirSync(join(dir, "server/dist"), { recursive: true });
  writeFileSync(join(dir, "server/dist/index.js"), script);
  return startLocalServer({
    runtime: dir,
    webDist: join(dir, "web/dist"),
    userData: dir,
    onExit,
    timeout,
    node: process.execPath,
  });
}
const healthy = `
console.log("not JSON");
const server=require("node:http").createServer((req,res)=>res.end(JSON.stringify({status:"ok"})));
server.listen(0,"127.0.0.1",()=>console.log(JSON.stringify({event:"server.started",authMode:"local",url:"http://127.0.0.1:"+server.address().port})));
`;
it("checks health and stops the same child only once", async () => {
  const exit = vi.fn();
  const server = await start(healthy, exit);
  await Promise.all([server.stop(), server.stop()]);
  await expect(fetch(server.origin)).rejects.toThrow();
  expect(exit).not.toHaveBeenCalled();
});
it("notifies the shell when a healthy child dies", async () => {
  const exit = vi.fn();
  const server = await start(
    `${healthy}server.on("request",()=>setTimeout(()=>process.exit(1),100))`,
    exit,
  );
  await vi.waitFor(() => expect(exit).toHaveBeenCalledOnce());
  await server.stop();
});
it("rejects an early exit", async () => {
  await expect(start("process.exit(1)")).rejects.toThrow("exited");
});
it("rejects malformed startup records", async () => {
  await expect(
    start('console.log(JSON.stringify({event:"server.started",url:"https://example.com"}))'),
  ).rejects.toThrow("Invalid");
});
it("rejects an unhealthy child", async () => {
  await expect(start(healthy.replace('"ok"', '"bad"'))).rejects.toThrow("unhealthy");
});
it("stops a child that never reports readiness", async () => {
  await expect(start("setInterval(()=>{},1000)", vi.fn(), 150)).rejects.toThrow("timed out");
});
it("passes the configured webDist as NIGHTSWATCH_WEB_DIST", async () => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-server-"));
  dirs.push(dir);
  const webDist = join(dir, "custom-web/dist");
  mkdirSync(join(dir, "server/dist"), { recursive: true });
  writeFileSync(
    join(dir, "server/dist/index.js"),
    `
const server=require("node:http").createServer((req,res)=>res.end(JSON.stringify({status:"ok",webDist:process.env.NIGHTSWATCH_WEB_DIST})));
server.listen(0,"127.0.0.1",()=>console.log(JSON.stringify({event:"server.started",authMode:"local",url:"http://127.0.0.1:"+server.address().port})));
`,
  );
  const server = await startLocalServer({
    runtime: dir,
    webDist,
    userData: dir,
    onExit: vi.fn(),
    timeout: 3000,
    node: process.execPath,
  });
  try {
    const res = await fetch(`${server.origin}/api/health`);
    expect(await res.json()).toEqual({ status: "ok", webDist });
  } finally {
    await server.stop();
  }
});
